/**
 * @file customer.ts
 * Dedicated backend router for Customer Dashboard.
 * Powers dashboard overview metrics, profile editing, transaction PIN, KYC submission,
 * wallet statements, manual payment proof, and notifications.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Router } from 'express';
import { db, hashPassword, verifyPassword, hashPin, verifyPin, User } from '../db/database.js';
import {
  parseToken,
  sanitizeUser,
  requireVerifiedEmail,
  generateToken,
  recordExpressSession,
  revokeAllExpressSessionsForUser,
  verifyCustomerTransactionPin,
  setOrUpdateCustomerPin,
} from './auth.js';
import { getDashboardConfig, normalizeDashboardKey } from '../services/dashboardConfig.js';
import { sendEmail } from '../services/mailer.js';
import { validateUploadFile, validateUploadBuffer, generateSecureFilename } from '../services/security.js';
import { sanitizeCustomerError } from '../services/errorSanitizer.js';
import { parseRawMultipart } from './routingAndManual.js';

export const customerRouter = Router();

function requireCustomer(req: any, res: any, next: any) {
  const session = parseToken(req.headers.authorization);
  if (!session) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  const user = db.findUserById(session.userId);
  if (!user) {
    return res.status(401).json({ error: 'User does not exist' });
  }
  if (user.status === 'suspended') {
    return res.status(403).json({ error: 'Account is suspended' });
  }
  req.user = user;
  next();
}

function safeUserResponse(user: User) {
  return sanitizeUser(user, true);
}

// GET /api/customer/dashboard-config
customerRouter.get('/dashboard-config', requireCustomer, (req: any, res) => {
  const dashKey = normalizeDashboardKey(req.user.assigned_dashboard, req.user.role);
  res.json({
    success: true,
    dashboard_key: dashKey,
    config: getDashboardConfig(dashKey, 'published'),
  });
});

// GET /api/customer/summary - Live dashboard overview metrics
customerRouter.get('/summary', requireCustomer, (req: any, res) => {
  const user = req.user;
  const userTxns = db.data.transactions.filter(t => t.user_id === user.id);
  const userOrders = db.data.telecom_orders.filter(o => o.user_id === user.id);
  const userVerifications = db.data.verifications.filter(v => v.user_id === user.id);
  const userNotifications = db.data.notifications.filter(n => n.user_id === user.id);

  const successfulTxns = userTxns.filter(t => t.status === 'successful');
  const pendingTxns = userTxns.filter(t => t.status === 'pending');
  const failedTxns = userTxns.filter(t => t.status === 'failed');

  const totalFunded = userTxns
    .filter(t => t.type === 'credit' && t.status === 'successful')
    .reduce((sum, t) => sum + t.amount, 0);

  const totalSpent = userTxns
    .filter(t => t.type === 'debit' && t.status === 'successful')
    .reduce((sum, t) => sum + t.amount, 0);

  // Combine and sort recent activities chronologically
  const activities = [
    ...userTxns.map(t => ({
      id: t.id,
      category: 'transaction',
      type: t.type,
      title: t.description,
      amount: t.amount,
      status: t.status,
      timestamp: t.created_at,
    })),
    ...userOrders.map(o => ({
      id: o.id,
      category: 'order',
      type: 'debit',
      title: `${o.network} ${o.plan} to ${o.phone}`,
      amount: o.amount,
      status: o.status,
      timestamp: o.created_at,
    })),
    ...userVerifications.map(v => ({
      id: v.id,
      category: 'verification',
      type: 'debit',
      title: `${v.type} Query: ${v.search_value}`,
      amount: v.cost,
      status: v.status,
      timestamp: v.created_at,
    })),
  ].sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

  // Announcements (published)
  const publishedAnnouncements = (db.data.announcements || [])
    .filter(a => a.status === 'published')
    .slice(0, 3);

  const safeUser = safeUserResponse(user);
  res.json({
    success: true,
    user: safeUser,
    dashboard_config: safeUser.dashboard_config,
    metrics: {
      wallet_balance: user.wallet_balance,
      total_transactions: userTxns.length,
      successful_transactions: successfulTxns.length,
      pending_transactions: pendingTxns.length,
      failed_transactions: failedTxns.length,
      total_funded: totalFunded,
      total_spent: totalSpent,
      total_orders: userOrders.length,
      total_verifications: userVerifications.length,
      unread_notifications_count: userNotifications.filter(n => !n.read).length,
    },
    recent_activities: activities.slice(0, 10),
    recent_orders: userOrders.slice(0, 5),
    recent_verifications: userVerifications.slice(0, 5),
    notifications: userNotifications.slice(0, 5),
    announcements: publishedAnnouncements,
    bank_details: null,
  });
});

// PUT /api/customer/profile - Edit customer profile
customerRouter.put('/profile', requireCustomer, (req: any, res) => {
  const { full_name, phone_number, address, state, lga, bio, avatar_url, date_of_birth, dob } = req.body;

  const updates: Partial<User> = {};
  if (full_name !== undefined) updates.full_name = String(full_name).trim();
  if (phone_number !== undefined) updates.phone_number = String(phone_number).trim();
  if (address !== undefined) updates.address = String(address).trim();
  if (state !== undefined) updates.state = String(state).trim();
  if (lga !== undefined) updates.lga = String(lga).trim();
  if (bio !== undefined) updates.bio = String(bio).trim();
  if (date_of_birth !== undefined || dob !== undefined) {
    const cleanDob = String(date_of_birth ?? dob ?? '').trim();
    updates.date_of_birth = cleanDob;
    updates.dob = cleanDob;
  }
  if (avatar_url !== undefined) {
    const rawAv = String(avatar_url || '').trim();
    if (
      rawAv === '' ||
      /^\/api\/customer\/avatar\/ht_av_[a-f0-9]{32}\.(?:jpg|png|webp)$/.test(rawAv) ||
      /^data:image\/svg\+xml[;,]/i.test(rawAv) ||
      /^https:\/\/[^\s<>"']+$/i.test(rawAv)
    ) {
      updates.avatar_url = rawAv;
    }
  }

  const updated = db.updateUser(req.user.id, updates);
  if (!updated) {
    return res.status(404).json({ error: 'User not found' });
  }

  db.logAudit('CUSTOMER_PROFILE_UPDATED', updates, req.user.id, req.user.email);

  res.json({
    success: true,
    message: 'Profile updated successfully',
    user: safeUserResponse(updated),
  });
});

// PUT /api/customer/password - Change password
customerRouter.put('/password', requireCustomer, (req: any, res) => {
  const { current_password, new_password } = req.body;

  if (!current_password || !new_password) {
    return res.status(400).json({ error: 'Both current password and new password are required' });
  }

  if (typeof new_password !== 'string' || new_password.length < 8) {
    return res.status(400).json({ error: 'New password must be at least 8 characters' });
  }

  if (!verifyPassword(current_password, req.user.password_hash, req.user.email)) {
    return res.status(401).json({ error: 'Current password is incorrect' });
  }

  req.user.password_hash = hashPassword(new_password);
  revokeAllExpressSessionsForUser(req.user, 'password_changed');
  const freshToken = recordExpressSession(req.user, req, 86400 * 7);

  db.logAudit('CUSTOMER_PASSWORD_CHANGED', { sessions_revoked: true }, req.user.id, req.user.email);

  db.addNotification(
    req.user.id,
    'Password Changed',
    'Your account password was updated successfully. Other active sessions were signed out.',
    'warning'
  );

  res.json({
    success: true,
    token: freshToken,
    message: 'Password changed successfully',
  });
});

// PUT /api/customer/pin - Set or update transaction PIN (unified dynamic length + weak PIN protection)
customerRouter.put('/pin', requireCustomer, (req: any, res) => {
  return setOrUpdateCustomerPin(req, res, req.user);
});

// POST /api/customer/verify-pin - Validate transaction PIN before sensitive operations (with lockout)
customerRouter.post('/verify-pin', requireCustomer, (req: any, res) => {
  if (!verifyCustomerTransactionPin(req, res, req.user, req.body?.pin ?? req.body?.transaction_pin)) {
    return;
  }
  return res.json({ success: true, verified: true, valid: true });
});

// PUT /api/customer/preferences - Update notification and security preferences
customerRouter.put('/preferences', requireCustomer, (req: any, res) => {
  const { notification_preferences, security_settings } = req.body;

  const updates: Partial<User> = {};
  if (notification_preferences) {
    updates.notification_preferences = {
      ...(req.user.notification_preferences || {
        email_alerts: true,
        sms_alerts: false,
        transaction_receipts: true,
        security_warnings: true,
      }),
      ...notification_preferences,
    };
  }
  if (security_settings) {
    updates.security_settings = {
      ...(req.user.security_settings || {
        two_factor_enabled: false,
        login_alerts: true,
      }),
      ...security_settings,
    };
  }

  const updated = db.updateUser(req.user.id, updates);
  res.json({
    success: true,
    message: 'Preferences updated successfully',
    user: safeUserResponse(updated!),
  });
});

// POST /api/customer/upload - Secure Document Upload (KYC, Receipts, Profile Image)
customerRouter.post('/upload', requireCustomer, (req: any, res) => {
  try {
    const { fileData, fileName, mimeType } = req.body;
    if (!fileData) {
      return res.status(400).json({ error: 'No file data provided' });
    }

    let buffer: Buffer;
    let declaredMime = mimeType;

    if (fileData.startsWith('data:')) {
      const match = fileData.match(/^data:([^;]+);base64,(.+)$/);
      if (!match) {
        return res.status(400).json({ error: 'Invalid data URI format' });
      }
      declaredMime = match[1];
      buffer = Buffer.from(match[2], 'base64');
    } else {
      buffer = Buffer.from(fileData, 'base64');
    }

    const validation = validateUploadBuffer(buffer, declaredMime, fileName);
    if (!validation.valid) {
      return res.status(400).json({ error: validation.error });
    }

    const secureName = generateSecureFilename(validation.extension);
    const documentId = `doc_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const relativeUrl = `/api/customer/document/${documentId}`;

    // Store in-memory document metadata for protected download
    if (!db.data.uploaded_documents) {
      (db.data as any).uploaded_documents = [];
    }

    (db.data as any).uploaded_documents.push({
      id: documentId,
      user_id: req.user.id,
      original_name: fileName || secureName,
      secure_name: secureName,
      mime_type: validation.mimeType,
      size_bytes: buffer.length,
      created_at: new Date().toISOString(),
      // store base64 data for protected retrieval
      data_uri: `data:${validation.mimeType};base64,${buffer.toString('base64')}`,
    });
    db.saveDatabase();

    db.logAudit('DOCUMENT_UPLOADED', { documentId, mimeType: validation.mimeType, sizeBytes: buffer.length }, req.user.id, req.user.email);

    return res.status(201).json({
      success: true,
      document_id: documentId,
      url: relativeUrl,
      secure_name: secureName,
      mime_type: validation.mimeType,
      size_bytes: buffer.length,
    });
  } catch (err: any) {
    return res.status(500).json({ error: sanitizeCustomerError(err?.message) });
  }
});

const AVATAR_UPLOAD_DIR = path.resolve(process.cwd(), 'server', 'db', 'avatar_uploads');
const AVATAR_MAX_BYTES = 2 * 1024 * 1024;

function detectStrictImageMagic(buffer: Buffer): { mime: string; ext: 'jpg' | 'png' | 'webp' } | null {
  if (!buffer || buffer.length === 0) return null;
  const hex = buffer.subarray(0, 12).toString('hex').toLowerCase();
  if (hex.startsWith('ffd8ff')) return { mime: 'image/jpeg', ext: 'jpg' };
  if (hex.startsWith('89504e470d0a1a0a')) return { mime: 'image/png', ext: 'png' };
  if (hex.startsWith('52494646') && buffer.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { mime: 'image/webp', ext: 'webp' };
  }
  return null;
}

// POST /api/customer/avatar - Restricted secure avatar photo upload (JPEG, PNG, WEBP only, <= 2MB)
customerRouter.post('/avatar', requireCustomer, (req: any, res) => {
  try {
    let buffer: Buffer | null = null;
    if (Buffer.isBuffer(req.body)) {
      const parsed = parseRawMultipart(req);
      const file = parsed.files.find(f => f.fieldName === 'file') || parsed.files[0];
      if (file?.buffer) {
        buffer = file.buffer;
      }
    } else {
      const raw = String(req.body?.file_data ?? req.body?.fileData ?? '').trim();
      if (raw) {
        const match = raw.match(/^data:[^;]+;base64,(.+)$/);
        buffer = Buffer.from(match ? match[1] : raw, 'base64');
      }
    }

    if (!buffer || buffer.length === 0) {
      return res.status(422).json({ error: 'Please select a JPEG, PNG, or WEBP image (max 2MB).' });
    }
    if (buffer.length > AVATAR_MAX_BYTES) {
      return res.status(422).json({ error: 'Profile image size exceeds the 2MB limit.' });
    }

    const detected = detectStrictImageMagic(buffer);
    if (!detected) {
      return res.status(422).json({ error: 'Only authentic JPEG, PNG, or WEBP images are permitted.' });
    }

    if (!fs.existsSync(AVATAR_UPLOAD_DIR)) {
      fs.mkdirSync(AVATAR_UPLOAD_DIR, { recursive: true });
    }

    const filename = `ht_av_${crypto.randomBytes(16).toString('hex')}.${detected.ext}`;
    const targetPath = path.resolve(AVATAR_UPLOAD_DIR, filename);
    if (!targetPath.startsWith(AVATAR_UPLOAD_DIR + path.sep)) {
      return res.status(500).json({ error: 'Invalid avatar storage destination.' });
    }

    fs.writeFileSync(targetPath, buffer);

    const prevAvatar = String(req.user.avatar_url || '');
    const prevMatch = prevAvatar.match(/^\/api\/customer\/avatar\/(ht_av_[a-f0-9]{32}\.(?:jpg|png|webp))$/);
    if (prevMatch) {
      const prevPath = path.resolve(AVATAR_UPLOAD_DIR, prevMatch[1]);
      if (prevPath.startsWith(AVATAR_UPLOAD_DIR + path.sep) && fs.existsSync(prevPath)) {
        try {
          fs.unlinkSync(prevPath);
        } catch {
          // ignore cleanup failures
        }
      }
    }

    const avatarUrl = `/api/customer/avatar/${filename}`;
    const updated = db.updateUser(req.user.id, { avatar_url: avatarUrl });
    db.logAudit('CUSTOMER_AVATAR_UPDATED', { filename, mime: detected.mime, sizeBytes: buffer.length }, req.user.id, req.user.email);

    return res.json({
      success: true,
      avatar_url: avatarUrl,
      file_name: filename,
      user: updated ? safeUserResponse(updated) : safeUserResponse(req.user),
      message: 'Profile photo updated successfully.',
    });
  } catch (err: any) {
    return res.status(500).json({ error: sanitizeCustomerError(err?.message) });
  }
});

// GET /api/customer/avatar/:filename - Safe confined image serving handler
customerRouter.get('/avatar/:filename', (req: any, res) => {
  const filename = path.basename(String(req.params.filename || ''));
  if (!/^ht_av_[a-f0-9]{32}\.(?:jpg|png|webp)$/.test(filename)) {
    return res.status(404).json({ error: 'Avatar image not found' });
  }
  const targetPath = path.resolve(AVATAR_UPLOAD_DIR, filename);
  if (!targetPath.startsWith(AVATAR_UPLOAD_DIR + path.sep) || !fs.existsSync(targetPath)) {
    return res.status(404).json({ error: 'Avatar image not found' });
  }
  const ext = path.extname(filename).toLowerCase();
  const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
  res.setHeader('Content-Type', mime);
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  return res.sendFile(targetPath);
});

// GET /api/customer/document/:id - Protected document retrieval (Requires ownership or admin)
customerRouter.get('/document/:id', requireCustomer, (req: any, res) => {
  const docs = (db.data as any).uploaded_documents || [];
  const doc = docs.find((d: any) => d.id === req.params.id);

  if (!doc) {
    return res.status(404).json({ error: 'Document not found' });
  }

  // Authorization check: User must own the document OR be an administrator
  const isOwner = doc.user_id === req.user.id;
  const isAdmin = req.user.role === 'admin' || req.user.role === 'superadmin';

  if (!isOwner && !isAdmin) {
    db.logAudit('UNAUTHORIZED_DOCUMENT_ACCESS', { documentId: req.params.id, targetUserId: doc.user_id }, req.user.id, req.user.email);
    return res.status(403).json({ error: 'Access denied: You do not have permission to view this document.' });
  }

  res.setHeader('Content-Type', doc.mime_type);
  res.setHeader('Content-Disposition', `inline; filename="${doc.secure_name}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');

  const base64Data = doc.data_uri.replace(/^data:[^;]+;base64,/, '');
  const buffer = Buffer.from(base64Data, 'base64');
  return res.send(buffer);
});

// POST /api/customer/kyc-submit - Submit KYC verification documents
customerRouter.post('/kyc-submit', requireCustomer, (req: any, res) => {
  if (!requireVerifiedEmail(req, res)) return;
  const { id_type, id_number, doc_url, notes } = req.body;

  if (!id_type || !id_number) {
    return res.status(400).json({ error: 'ID Type and ID number are required' });
  }

  if (doc_url) {
    const fileCheck = validateUploadFile(doc_url);
    if (!fileCheck.valid) {
      return res.status(400).json({ error: fileCheck.error });
    }
  }

  const existingDocs = req.user.kyc_documents || [];
  const newDoc = {
    id: `kyc_${Date.now()}`,
    id_type,
    id_number,
    doc_url: doc_url ? String(doc_url).trim() : '',
    submitted_at: new Date().toISOString(),
    status: 'pending' as const,
    review_notes: notes || 'Pending admin compliance review',
  };

  const updated = db.updateUser(req.user.id, {
    kyc_status: 'pending',
    kyc_documents: [newDoc, ...existingDocs],
  });

  db.logAudit('KYC_DOCUMENT_SUBMITTED', { id_type, id_number }, req.user.id, req.user.email);

  db.addNotification(
    req.user.id,
    'KYC Submission Received',
    `Your ${id_type} document has been submitted and is currently under compliance review.`,
    'info'
  );

  res.json({
    success: true,
    message: 'KYC documents submitted successfully. Status is now PENDING review.',
    user: safeUserResponse(updated!),
  });
});

// POST /api/customer/manual-funding - Discontinued
customerRouter.post('/manual-funding', requireCustomer, (_req: any, res) => {
  return res.status(410).json({
    error: 'Direct Bank Transfer and Bank Transfer Proof submission have been discontinued. Please fund your wallet via Paystack.',
  });
});

// GET /api/customer/notifications
customerRouter.get('/notifications', requireCustomer, (req: any, res) => {
  const userNotifs = db.data.notifications.filter(n => n.user_id === req.user.id);
  res.json({
    success: true,
    notifications: userNotifs,
    unread_count: userNotifs.filter(n => !n.read).length,
  });
});

// PUT /api/customer/notifications/:id/read
customerRouter.put('/notifications/:id/read', requireCustomer, (req: any, res) => {
  const notif = db.data.notifications.find(n => n.id === req.params.id && n.user_id === req.user.id);
  if (notif) {
    notif.read = true;
    db.saveDatabase();
  }
  res.json({ success: true });
});

// PUT /api/customer/notifications/read-all
customerRouter.put('/notifications/read-all', requireCustomer, (req: any, res) => {
  db.data.notifications.forEach(n => {
    if (n.user_id === req.user.id) {
      n.read = true;
    }
  });
  db.saveDatabase();
  res.json({ success: true, message: 'All notifications marked as read' });
});

// GET /api/customer/statement - Generate customer financial statement
customerRouter.get('/statement', requireCustomer, (req: any, res) => {
  const { startDate, endDate } = req.query;
  let txns = db.data.transactions.filter(t => t.user_id === req.user.id);

  if (startDate) {
    txns = txns.filter(t => new Date(t.created_at) >= new Date(String(startDate)));
  }
  if (endDate) {
    txns = txns.filter(t => new Date(t.created_at) <= new Date(String(endDate)));
  }

  const totalCredits = txns
    .filter(t => t.type === 'credit' && t.status === 'successful')
    .reduce((sum, t) => sum + t.amount, 0);

  const totalDebits = txns
    .filter(t => t.type === 'debit' && t.status === 'successful')
    .reduce((sum, t) => sum + t.amount, 0);

  res.json({
    success: true,
    account: {
      fullName: req.user.full_name,
      email: req.user.email,
      phone: req.user.phone_number,
      tier: req.user.tier,
      kycStatus: req.user.kyc_status,
      currentBalance: req.user.wallet_balance,
    },
    statement: {
      generatedAt: new Date().toISOString(),
      period: { startDate: startDate || 'All Time', endDate: endDate || 'Present' },
      totalCredits,
      totalDebits,
      netFlow: totalCredits - totalDebits,
      transactionCount: txns.length,
      transactions: txns,
    },
  });
});

// POST /api/customer/support-ticket - Submit support message from dashboard
customerRouter.post('/support-ticket', requireCustomer, async (req: any, res) => {
  const { subject, message, priority = 'medium' } = req.body;

  if (!subject || !message) {
    return res.status(400).json({ error: 'Subject and message are required' });
  }

  const ticketId = `TKT-${Date.now().toString().slice(-6)}`;
  const nowIso = new Date().toISOString();
  const storeData = db.data as any;
  if (!Array.isArray(storeData.support_tickets)) {
    storeData.support_tickets = [];
  }
  const newTicket = {
    id: ticketId,
    user_id: req.user.id,
    subject: String(subject).trim(),
    priority: ['low', 'medium', 'high', 'urgent'].includes(String(priority)) ? String(priority) : 'medium',
    status: 'open',
    department: 'Customer Support',
    customer_name: req.user.full_name,
    customer_email: req.user.email,
    customer_phone: req.user.phone_number,
    customer_tier: req.user.tier || 1,
    customer_balance: req.user.wallet_balance || 0,
    reply_count: 1,
    replies: [
      {
        id: `rep_${Date.now()}`,
        user_id: req.user.id,
        is_staff: false,
        message: String(message).trim(),
        author_name: req.user.full_name,
        author_role: req.user.role,
        created_at: nowIso,
      },
    ],
    created_at: nowIso,
    updated_at: nowIso,
  };
  storeData.support_tickets.unshift(newTicket);
  db.saveDatabase();

  db.logAudit('SUPPORT_TICKET_CREATED', { ticketId, subject, priority, messageLength: message.length }, req.user.id, req.user.email);

  db.addNotification(
    req.user.id,
    'Support Ticket Opened',
    `Your ticket "${subject}" has been received. Ticket ID: ${ticketId}.`,
    'info'
  );

  try {
    await sendEmail(
      db.data.branding?.support_email || 'support@hambaktech.com.ng',
      `[Support Ticket] ${subject} - From ${req.user.full_name}`,
      `<p><strong>User:</strong> ${req.user.full_name} (${req.user.email})</p>
       <p><strong>Priority:</strong> ${priority}</p>
       <p><strong>Message:</strong></p>
       <p>${message}</p>`
    );
  } catch (e) {}

  res.json({
    success: true,
    ticketId,
    message: 'Support ticket submitted. A representative will attend to your request shortly.',
  });
});

// -------------------------------------------------------------
// PHASE 8: CUSTOMER MESSAGES, STORE, ACADEMY, REPORTS
// -------------------------------------------------------------

// GET /api/customer/messages - System messages and official communications
customerRouter.get('/messages', requireCustomer, (req: any, res) => {
  const allMessages = db.data.customer_messages || [];
  const userMessages = allMessages.filter(m => m.user_id === req.user.id || m.user_id === 'all');
  const unreadCount = userMessages.filter(m => !m.read).length;

  res.json({
    success: true,
    count: userMessages.length,
    unreadCount,
    messages: userMessages,
  });
});

// PUT /api/customer/messages/:id/read - Mark message as read
customerRouter.put('/messages/:id/read', requireCustomer, (req: any, res) => {
  const ok = db.markCustomerMessageRead(req.params.id);
  res.json({ success: ok, message: ok ? 'Message marked as read' : 'Message not found' });
});

// GET /api/customer/store - Stored products and waitlist status
customerRouter.get('/store', requireCustomer, (req: any, res) => {
  const subs: any[] = (db.data as any).feature_subscriptions || [];
  const sub = subs.find(s => s.user_id === req.user.id && s.feature_key === 'hardware_store');
  res.json({
    success: true,
    items: (db.data.store_items || []).filter(i => i.status !== 'draft'),
    settings: db.data.store_settings || {
      store_name: 'HambakTech Hardware & Agent Supplies Store',
      status: 'coming_soon',
      coming_soon_message: 'Our hardware store for biometric scanners, card printers, and POS accessories is launching soon!',
    },
    waitlist_subscribed: Boolean(sub && sub.subscribed),
    waitlist_email: sub?.email || req.user.email,
  });
});

// POST /api/customer/store/waitlist - Join hardware store waitlist
customerRouter.post('/store/waitlist', requireCustomer, (req: any, res) => {
  const email = String(req.body?.email || req.user.email || '').trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'Please provide a valid email address.' });
  }

  const storeData = db.data as any;
  if (!Array.isArray(storeData.feature_subscriptions)) {
    storeData.feature_subscriptions = [];
  }
  const existing = storeData.feature_subscriptions.find(
    (s: any) => s.user_id === req.user.id && s.feature_key === 'hardware_store'
  );
  const nowIso = new Date().toISOString();
  if (existing) {
    existing.email = email;
    existing.subscribed = true;
    existing.updated_at = nowIso;
  } else {
    storeData.feature_subscriptions.push({
      id: `fsub_${Date.now()}`,
      user_id: req.user.id,
      feature_key: 'hardware_store',
      email,
      subscribed: true,
      created_at: nowIso,
      updated_at: nowIso,
    });
  }
  db.saveDatabase();
  db.logAudit('STORE_WAITLIST_JOINED', { email }, req.user.id, req.user.email);

  res.json({
    success: true,
    waitlist_subscribed: true,
    waitlist_email: email,
    message: `You are on the priority Hardware Store waitlist (${email}).`,
  });
});

// Academy routes handled by server/routes/academy.ts (customerAcademyRouter)

// GET /api/customer/reports - Customer personal analytics
customerRouter.get('/reports', requireCustomer, (req: any, res) => {
  const userTxns = (db.data.transactions || []).filter(t => t.user_id === req.user.id);
  const userOrders = (db.data.telecom_orders || []).filter(o => o.user_id === req.user.id);
  const userVerifs = (db.data.verifications || []).filter(v => v.user_id === req.user.id);

  const totalSpent = userTxns.filter(t => t.type === 'debit' && t.status === 'successful').reduce((s, t) => s + t.amount, 0);
  const totalFunded = userTxns.filter(t => t.type === 'credit' && t.status === 'successful').reduce((s, t) => s + t.amount, 0);

  const categoryBreakdown = {
    nin_verification: userTxns.filter(t => t.category === 'nin_verification' && t.status === 'successful').reduce((s, t) => s + t.amount, 0),
    bvn_verification: userTxns.filter(t => t.category === 'bvn_verification' && t.status === 'successful').reduce((s, t) => s + t.amount, 0),
    data_purchase: userTxns.filter(t => t.category === 'data_purchase' && t.status === 'successful').reduce((s, t) => s + t.amount, 0),
    airtime: userTxns.filter(t => t.category === 'airtime' && t.status === 'successful').reduce((s, t) => s + t.amount, 0),
    cable_tv: userTxns.filter(t => t.category === 'cable_tv' && t.status === 'successful').reduce((s, t) => s + t.amount, 0),
    store_purchase: userTxns.filter(t => t.category === 'store_purchase' && t.status === 'successful').reduce((s, t) => s + t.amount, 0),
  };

  const subs: any[] = (db.data as any).feature_subscriptions || [];
  const reportSub = subs.find(s => s.user_id === req.user.id && s.feature_key === 'financial_reports');

  res.json({
    success: true,
    settings: db.data.reports_settings,
    notify_subscribed: Boolean(reportSub && reportSub.subscribed),
    analytics: {
      totalSpent,
      totalFunded,
      currentBalance: req.user.wallet_balance,
      categoryBreakdown,
      ordersCount: userOrders.length,
      verificationsCount: userVerifs.length,
      transactionsCount: userTxns.length,
      recentTransactions: userTxns.slice(0, 10),
    },
  });
});

// POST /api/customer/reports/notify - Toggle live release notification for reports
customerRouter.post('/reports/notify', requireCustomer, (req: any, res) => {
  const subscribed = req.body?.subscribed !== undefined ? Boolean(req.body.subscribed) : true;
  const email = String(req.user.email || '').trim().toLowerCase();
  const storeData = db.data as any;
  if (!Array.isArray(storeData.feature_subscriptions)) {
    storeData.feature_subscriptions = [];
  }
  const existing = storeData.feature_subscriptions.find(
    (s: any) => s.user_id === req.user.id && s.feature_key === 'financial_reports'
  );
  const nowIso = new Date().toISOString();
  if (existing) {
    existing.subscribed = subscribed;
    existing.email = email;
    existing.updated_at = nowIso;
  } else {
    storeData.feature_subscriptions.push({
      id: `fsub_${Date.now()}`,
      user_id: req.user.id,
      feature_key: 'financial_reports',
      email,
      subscribed,
      created_at: nowIso,
      updated_at: nowIso,
    });
  }
  db.saveDatabase();
  db.logAudit('REPORTS_NOTIFY_UPDATED', { subscribed }, req.user.id, req.user.email);

  res.json({
    success: true,
    notify_subscribed: subscribed,
    message: subscribed
      ? 'Subscribed to live release notifications for Financial Reports.'
      : 'Unsubscribed from Financial Reports release notifications.',
  });
});
