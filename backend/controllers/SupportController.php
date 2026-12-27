<?php
/**
 * @file SupportController.php
 * Enterprise Support & Help Centre Controller
 * Real-time customer ticketing, staff assignment, internal notes, attachments, and status tracking
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use Exception;
use Throwable;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\Security;
use HambakTech\Core\Auth;
use HambakTech\Services\MailService;
use HambakTech\Services\ResultDocumentService;

class SupportController
{
    private Database $db;

    public function __construct()
    {
        $this->db = Database::getInstance();
    }

    private function hasStaffSupportAccess(array $user): bool
    {
        $role = strtolower((string)($user['role'] ?? 'customer'));
        if (!in_array($role, Auth::CONSOLE_ROLES, true)) {
            return false;
        }
        if ($role === 'superadmin') {
            return true;
        }
        $perms = is_array($user['permissions'] ?? null) ? $user['permissions'] : [];
        return in_array('*', $perms, true) || in_array('support', $perms, true);
    }

    private function normalizeTicketRow(array $ticket): array
    {
        $rawCat = trim((string)($ticket['category'] ?? ''));
        if ($rawCat === '') {
            $rawDept = strtolower(trim((string)($ticket['department'] ?? '')));
            if ($rawDept !== '' && $rawDept !== 'general support') {
                $rawCat = preg_replace('/[^a-z0-9]+/', '_', $rawDept) ?: 'general';
            } else {
                $rawCat = 'general';
            }
        }
        $ticket['category'] = $rawCat;
        $ticket['department'] = trim((string)($ticket['department'] ?? '')) ?: 'General Support';
        $ticket['priority'] = strtolower(trim((string)($ticket['priority'] ?? ''))) ?: 'medium';
        $ticket['status'] = strtolower(trim((string)($ticket['status'] ?? ''))) ?: 'open';
        $ticket['subject'] = trim((string)($ticket['subject'] ?? '')) ?: 'Support Inquiry';
        return $ticket;
    }

    /**
     * 1. GET /api/support/tickets (Customer tickets)
     */
    public function customerTickets(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $tickets = $this->db->fetchAll(
            'SELECT t.*, 
                    (SELECT COUNT(*) FROM support_replies r WHERE r.ticket_id = t.id) as reply_count,
                    (SELECT r.created_at FROM support_replies r WHERE r.ticket_id = t.id ORDER BY r.created_at DESC LIMIT 1) as last_reply_at
             FROM support_tickets t
             WHERE t.user_id = :uid
             ORDER BY t.updated_at DESC',
            ['uid' => $user['id']]
        );

        foreach ($tickets as &$t) {
            $t = $this->normalizeTicketRow($t);
        }

        Response::success(['tickets' => $tickets]);
    }

    /**
     * 2. POST /api/support/tickets (Create customer ticket)
     */
    public function createTicket(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $subject = trim((string)$request->input('subject', ''));
        $category = trim((string)$request->input('category', 'general'));
        $department = trim((string)$request->input('department', $category ?: 'General Support'));
        $priority = strtolower(trim((string)$request->input('priority', 'medium')));
        $message = trim((string)$request->input('message', $request->input('description', '')));
        $attachmentUrl = trim((string)$request->input('attachment_url', ''));
        $rawAttachments = $request->input('attachments', []);
        if ($attachmentUrl === '' && is_array($rawAttachments) && !empty($rawAttachments)) {
            $firstAtt = $rawAttachments[0] ?? null;
            if (is_string($firstAtt)) {
                $attachmentUrl = trim($firstAtt);
            } elseif (is_array($firstAtt)) {
                $attachmentUrl = trim((string)($firstAtt['file_url'] ?? $firstAtt['url'] ?? ''));
            }
        }

        if (empty($subject) || empty($message)) {
            Response::error('Subject and message are required to open a support ticket.', 422);
        }

        if (!in_array($priority, ['low', 'medium', 'high', 'urgent'], true)) {
            $priority = 'medium';
        }

        $attDocIds = [];
        if ($attachmentUrl !== '') {
            $extractedId = ResultDocumentService::extractDocumentIdFromValue($attachmentUrl);
            if ($extractedId === null) {
                Response::error('Invalid attachment reference. Please upload the attachment securely first.', 422);
                return;
            }
            $attDocIds[] = $extractedId;
        }
        $explicitAttId = trim((string)$request->input('attachment_id', ''));
        if ($explicitAttId !== '') {
            $extractedExplicit = ResultDocumentService::extractDocumentIdFromValue($explicitAttId);
            if ($extractedExplicit === null) {
                Response::error('Invalid attachment identifier.', 422);
                return;
            }
            if (!in_array($extractedExplicit, $attDocIds, true)) {
                $attDocIds[] = $extractedExplicit;
            }
        }
        if (is_array($rawAttachments)) {
            foreach ($rawAttachments as $entry) {
                $did = ResultDocumentService::extractDocumentIdFromValue($entry);
                if ($did !== null && !in_array($did, $attDocIds, true)) {
                    $attDocIds[] = $did;
                }
            }
        }
        $rawDocIds = $request->input('document_ids', []);
        if (is_array($rawDocIds)) {
            foreach ($rawDocIds as $entry) {
                $did = ResultDocumentService::extractDocumentIdFromValue($entry);
                if ($did !== null && !in_array($did, $attDocIds, true)) {
                    $attDocIds[] = $did;
                }
            }
        }
        if (!empty($attDocIds)) {
            try {
                ResultDocumentService::validateDocumentsForLinking(
                    $this->db,
                    (string)$user['id'],
                    $attDocIds,
                    'support_ticket',
                    null,
                    true
                );
            } catch (\InvalidArgumentException $e) {
                Response::error($e->getMessage(), 422);
                return;
            } catch (\RuntimeException $e) {
                Response::error($e->getMessage(), 409);
                return;
            }
        }

        $ticketId = 'TCK-' . strtoupper(substr(md5(uniqid((string)mt_rand(), true)), 0, 8));

        try {
            $this->db->execute(
                'INSERT INTO support_tickets (id, ticket_number, user_id, subject, category, priority, status, department, description, created_at, updated_at)
                 VALUES (:id, :tnum, :uid, :sub, :cat, :prio, "open", :dept, :desc, NOW(), NOW())',
                [
                    'id' => $ticketId,
                    'tnum' => $ticketId,
                    'uid' => $user['id'],
                    'sub' => $subject,
                    'cat' => $category ?: 'general',
                    'prio' => $priority,
                    'dept' => $department,
                    'desc' => $message,
                ]
            );
        } catch (Exception) {
            $this->db->execute(
                'INSERT INTO support_tickets (id, user_id, subject, priority, status, department, created_at, updated_at)
                 VALUES (:id, :uid, :sub, :prio, "open", :dept, NOW(), NOW())',
                [
                    'id' => $ticketId,
                    'uid' => $user['id'],
                    'sub' => $subject,
                    'prio' => $priority,
                    'dept' => $department,
                ]
            );
        }

        $replyId = Security::generateUuid();
        $this->db->execute(
            'INSERT INTO support_replies (id, ticket_id, user_id, is_staff, message, attachment_url, created_at)
             VALUES (:id, :tid, :uid, 0, :msg, :att, NOW())',
            [
                'id' => $replyId,
                'tid' => $ticketId,
                'uid' => $user['id'],
                'msg' => $message,
                'att' => !empty($attachmentUrl) ? $attachmentUrl : null,
            ]
        );

        if (!empty($attDocIds)) {
            ResultDocumentService::linkUploadedDocuments(
                $this->db,
                (string)$user['id'],
                $attDocIds,
                'support_ticket',
                $ticketId,
                true
            );
            ResultDocumentService::recordDocumentAudit($this->db, $user, 'SUPPORT_TICKET_DOCUMENTS_LINKED', [
                'ticket_id' => $ticketId,
                'document_ids' => $attDocIds,
            ], $request->getIp());
        }

        // Notify admins in audit logs
        $this->db->execute(
            'INSERT INTO audit_logs (id, user_id, user_email, action, details, ip_address, created_at)
             VALUES (:id, :uid, :email, "SUPPORT_TICKET_OPENED", :details, :ip, NOW())',
            [
                'id' => Security::generateUuid(),
                'uid' => $user['id'],
                'email' => $user['email'],
                'details' => json_encode(['ticket_id' => $ticketId, 'subject' => $subject, 'category' => $category, 'priority' => $priority]),
                'ip' => $request->getIp(),
            ]
        );

        // Email confirmation to customer + notification to support@hambaktech.com.ng
        try {
            $mailer = new MailService();
            $safeName = htmlspecialchars((string)($user['full_name'] ?? 'Valued Customer'), ENT_QUOTES, 'UTF-8');
            $safeSubject = htmlspecialchars($subject, ENT_QUOTES, 'UTF-8');
            $safeDept = htmlspecialchars($department, ENT_QUOTES, 'UTF-8');
            $safeMsg = nl2br(htmlspecialchars($message, ENT_QUOTES, 'UTF-8'));

            $custHtml = "<div style='font-family:Inter,Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;'>"
                . "<h2 style='margin:0 0 12px;color:#0f172a;'>Support Ticket Opened: {$ticketId}</h2>"
                . "<p style='color:#334155;'>Hello <strong>{$safeName}</strong>,</p>"
                . "<p style='color:#334155;'>Thank you for reaching out to HAMBAKTECH Support. Your ticket has been logged and assigned to our <strong>{$safeDept}</strong> desk.</p>"
                . "<div style='background:#f8fafc;border:1px solid #e2e8f0;padding:14px;border-radius:8px;margin:16px 0;'>"
                . "<div style='font-weight:700;color:#0f172a;margin-bottom:6px;'>{$safeSubject}</div>"
                . "<div style='color:#475569;font-size:13px;'>{$safeMsg}</div></div>"
                . "<p style='color:#64748b;font-size:12px;'>You can reply directly to this email or continue the conversation inside the Support Centre on your dashboard.</p></div>";

            $mailer->send(
                (string)$user['email'],
                (string)($user['full_name'] ?? 'Customer'),
                "[{$ticketId}] We received your support request: {$subject}",
                $custHtml,
                null,
                MailService::SUPPORT_OPTIONS + ['audit_action' => 'SUPPORT_TICKET_CONFIRMATION_EMAIL']
            );

            $adminHtml = "<div style='font-family:Inter,Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;'>"
                . "<h3 style='margin:0 0 8px;color:#0f172a;'>New Support Ticket: {$ticketId} (" . strtoupper($priority) . ")</h3>"
                . "<p style='color:#334155;font-size:13px;'><strong>Customer:</strong> {$safeName} (" . htmlspecialchars((string)$user['email'], ENT_QUOTES, 'UTF-8') . ")</p>"
                . "<p style='color:#334155;font-size:13px;'><strong>Department:</strong> {$safeDept}</p>"
                . "<p style='color:#334155;font-size:13px;'><strong>Subject:</strong> {$safeSubject}</p>"
                . "<div style='background:#f8fafc;border:1px solid #e2e8f0;padding:12px;border-radius:8px;font-size:13px;color:#334155;'>{$safeMsg}</div></div>";

            $mailer->send(
                'support@hambaktech.com.ng',
                'HAMBAKTECH Support Team',
                "[New Ticket {$ticketId}] {$subject}",
                $adminHtml,
                null,
                MailService::SUPPORT_OPTIONS + ['audit_action' => 'SUPPORT_TICKET_TEAM_ALERT']
            );
        } catch (Throwable) {
        }

        $ticket = $this->db->fetchOne('SELECT * FROM support_tickets WHERE id = :id', ['id' => $ticketId]);
        if ($ticket) {
            $ticket = $this->normalizeTicketRow($ticket);
        }
        Response::success([
            'ticket' => $ticket,
            'ticket_id' => $ticketId,
            'ticketId' => $ticketId,
            'ticket_reference' => $ticketId,
        ], 'Support ticket created successfully. Our team will review shortly.', 201);
    }

    /**
     * POST /api/support/upload (Upload support attachment securely)
     */
    public function uploadAttachment(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $rawTicketId = trim((string)($request->input('ticket_id') ?? $request->input('application_id', '')));
        $linkedTicketId = null;
        if ($rawTicketId !== '') {
            $tRow = $this->db->fetchOne('SELECT id, user_id FROM support_tickets WHERE id = :tid LIMIT 1', ['tid' => $rawTicketId]);
            if (!$tRow || ((string)$tRow['user_id'] !== (string)$user['id'] && !$this->hasStaffSupportAccess($user))) {
                Response::forbidden('Referenced support ticket was not found or belongs to another customer.');
            }
            $linkedTicketId = (string)$tRow['id'];
        }

        if (!isset($_FILES['file']) || $_FILES['file']['error'] !== UPLOAD_ERR_OK) {
            Response::error('Valid attachment file is required.', 422);
        }

        try {
            $stored = ResultDocumentService::storeUploadedDocument($this->db, $_FILES['file'], (string)$user['id'], [
                'document_type' => 'support_attachment',
                'application_domain' => $linkedTicketId !== null ? 'support_ticket' : null,
                'application_id' => $linkedTicketId,
                'subdir' => 'uploads',
                'prefix' => 'support',
                'file_url_prefix' => '/api/customer/document/',
                'max_bytes' => 5 * 1024 * 1024,
                'allowed_exts' => ['jpg', 'jpeg', 'png', 'webp', 'pdf'],
            ]);
        } catch (\InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        } catch (Throwable $e) {
            Security::logPrivateError('SupportAttachmentUpload', $e, ['user_id' => $user['id'], 'ticket_id' => $linkedTicketId]);
            Response::error('Failed to securely store support attachment.', 500);
        }

        ResultDocumentService::recordDocumentAudit($this->db, $user, 'SUPPORT_ATTACHMENT_UPLOADED', [
            'document_id' => $stored['id'],
            'ticket_id' => $linkedTicketId,
            'sha256_hash' => $stored['sha256_hash'],
            'file_size' => $stored['file_size'],
        ], $request->getIp());

        Response::success([
            'id' => $stored['id'],
            'file_url' => $stored['file_url'],
            'file_name' => $stored['original_name'],
            'mime_type' => $stored['mime_type'],
            'sha256_hash' => $stored['sha256_hash'],
        ], 'Support attachment uploaded securely.');
    }

    /**
     * 3. GET /api/support/tickets/:id (Ticket conversation)
     */
    public function getTicketDetails(Request $request, array $params): void
    {
        $user = Auth::requireAuth($request);
        $ticketId = $params['id'] ?? '';
        $isAdmin = $this->hasStaffSupportAccess($user);

        $ticket = $this->db->fetchOne(
            'SELECT t.*, u.full_name as customer_name, u.email as customer_email, u.phone_number as customer_phone
             FROM support_tickets t
             JOIN users u ON u.id = t.user_id
             WHERE t.id = :tid',
            ['tid' => $ticketId]
        );

        if (!$ticket) {
            Response::error('Support ticket not found.', 404);
        }

        // Customer access check
        if (!$isAdmin && $ticket['user_id'] !== $user['id']) {
            Response::error('Unauthorized access to this support ticket.', 403);
        }

        $sql = 'SELECT r.*, u.full_name as author_name, u.role as author_role
                FROM support_replies r
                JOIN users u ON u.id = r.user_id
                WHERE r.ticket_id = :tid ';
        if (!$isAdmin) {
            $sql .= 'AND (r.is_internal_note IS NULL OR r.is_internal_note = 0) ';
        }
        $sql .= 'ORDER BY r.created_at ASC';

        try {
            $replies = $this->db->fetchAll($sql, ['tid' => $ticketId]);
        } catch (Exception) {
            $replies = $this->db->fetchAll(
                'SELECT r.*, u.full_name as author_name, u.role as author_role
                 FROM support_replies r
                 JOIN users u ON u.id = r.user_id
                 WHERE r.ticket_id = :tid
                 ORDER BY r.created_at ASC',
                ['tid' => $ticketId]
            );
        }

        foreach ($replies as &$r) {
            $r['is_staff'] = (bool)$r['is_staff'];
            $r['is_internal_note'] = (bool)($r['is_internal_note'] ?? false);
            if (!empty($r['attachment_url']) && empty($r['attachments'])) {
                $r['attachments'] = [['file_url' => $r['attachment_url']]];
            }
        }

        $ticket = $this->normalizeTicketRow($ticket);

        Response::success([
            'ticket' => $ticket,
            'replies' => $replies,
        ]);
    }

    /**
     * 4. POST /api/support/tickets/:id/reply (Reply to ticket)
     */
    public function replyTicket(Request $request, array $params): void
    {
        $user = Auth::requireAuth($request);
        $ticketId = $params['id'] ?? '';
        $message = trim((string)$request->input('message', ''));
        $attachmentUrl = trim((string)$request->input('attachment_url', ''));
        $rawAttachments = $request->input('attachments', []);
        if ($attachmentUrl === '' && is_array($rawAttachments) && !empty($rawAttachments)) {
            $firstAtt = $rawAttachments[0] ?? null;
            if (is_string($firstAtt)) {
                $attachmentUrl = trim($firstAtt);
            } elseif (is_array($firstAtt)) {
                $attachmentUrl = trim((string)($firstAtt['file_url'] ?? $firstAtt['url'] ?? ''));
            }
        }
        $isAdmin = $this->hasStaffSupportAccess($user);
        $isInternalNote = $isAdmin && (bool)$request->input('is_internal_note', false);
        $requestedStatus = strtolower(trim((string)$request->input('status', '')));

        if (empty($message)) {
            Response::error('Message cannot be empty.', 422);
        }

        $ticket = $this->db->fetchOne('SELECT * FROM support_tickets WHERE id = :tid', ['tid' => $ticketId]);
        if (!$ticket) {
            Response::error('Support ticket not found.', 404);
        }

        if (!$isAdmin && $ticket['user_id'] !== $user['id']) {
            Response::error('Unauthorized access to this support ticket.', 403);
        }

        $replyDocIds = [];
        if ($attachmentUrl !== '') {
            $extractedId = ResultDocumentService::extractDocumentIdFromValue($attachmentUrl);
            if ($extractedId === null) {
                Response::error('Invalid attachment reference. Please upload the attachment securely first.', 422);
                return;
            }
            $replyDocIds[] = $extractedId;
        }
        $explicitAttId = trim((string)$request->input('attachment_id', ''));
        if ($explicitAttId !== '') {
            $extractedExplicit = ResultDocumentService::extractDocumentIdFromValue($explicitAttId);
            if ($extractedExplicit === null) {
                Response::error('Invalid attachment identifier.', 422);
                return;
            }
            if (!in_array($extractedExplicit, $replyDocIds, true)) {
                $replyDocIds[] = $extractedExplicit;
            }
        }
        if (is_array($rawAttachments)) {
            foreach ($rawAttachments as $entry) {
                $did = ResultDocumentService::extractDocumentIdFromValue($entry);
                if ($did !== null && !in_array($did, $replyDocIds, true)) {
                    $replyDocIds[] = $did;
                }
            }
        }
        $rawDocIds = $request->input('document_ids', []);
        if (is_array($rawDocIds)) {
            foreach ($rawDocIds as $entry) {
                $did = ResultDocumentService::extractDocumentIdFromValue($entry);
                if ($did !== null && !in_array($did, $replyDocIds, true)) {
                    $replyDocIds[] = $did;
                }
            }
        }
        if (!empty($replyDocIds)) {
            try {
                ResultDocumentService::validateDocumentsForLinking(
                    $this->db,
                    (string)$user['id'],
                    $replyDocIds,
                    'support_ticket',
                    (string)$ticket['id'],
                    true
                );
            } catch (\InvalidArgumentException $e) {
                Response::error($e->getMessage(), 422);
                return;
            } catch (\RuntimeException $e) {
                Response::error($e->getMessage(), 409);
                return;
            }
        }

        $replyId = Security::generateUuid();
        $isStaff = $isAdmin ? 1 : 0;

        try {
            $this->db->execute(
                'INSERT INTO support_replies (id, ticket_id, user_id, is_staff, is_internal_note, message, attachment_url, created_at)
                 VALUES (:id, :tid, :uid, :staff, :note, :msg, :att, NOW())',
                [
                    'id' => $replyId,
                    'tid' => $ticketId,
                    'uid' => $user['id'],
                    'staff' => $isStaff,
                    'note' => $isInternalNote ? 1 : 0,
                    'msg' => $message,
                    'att' => !empty($attachmentUrl) ? $attachmentUrl : null,
                ]
            );
        } catch (Exception) {
            $this->db->execute(
                'INSERT INTO support_replies (id, ticket_id, user_id, is_staff, message, attachment_url, created_at)
                 VALUES (:id, :tid, :uid, :staff, :msg, :att, NOW())',
                [
                    'id' => $replyId,
                    'tid' => $ticketId,
                    'uid' => $user['id'],
                    'staff' => $isStaff,
                    'msg' => $message,
                    'att' => !empty($attachmentUrl) ? $attachmentUrl : null,
                ]
            );
        }

        if (!empty($replyDocIds)) {
            ResultDocumentService::linkUploadedDocuments(
                $this->db,
                (string)$user['id'],
                $replyDocIds,
                'support_ticket',
                (string)$ticket['id'],
                true
            );
            ResultDocumentService::recordDocumentAudit($this->db, $user, 'SUPPORT_REPLY_DOCUMENTS_LINKED', [
                'ticket_id' => $ticket['id'],
                'reply_id' => $replyId,
                'document_ids' => $replyDocIds,
            ], $request->getIp());
        }

        // Update ticket status if not merely an internal note (or if status explicitly requested)
        $allowedStatuses = ['open', 'pending', 'in_progress', 'waiting_customer', 'resolved', 'closed'];
        if (!empty($requestedStatus) && in_array($requestedStatus, $allowedStatuses, true)) {
            $newStatus = $requestedStatus;
        } elseif ($isInternalNote) {
            $newStatus = $ticket['status'];
        } else {
            $newStatus = $isAdmin ? 'waiting_customer' : 'open';
        }

        try {
            $this->db->execute(
                'UPDATE support_tickets SET status = :st, updated_at = NOW() WHERE id = :tid',
                ['st' => $newStatus, 'tid' => $ticketId]
            );
        } catch (Exception) {
            $fallbackStatus = ($newStatus === 'waiting_customer') ? 'pending' : $newStatus;
            $this->db->execute(
                'UPDATE support_tickets SET status = :st, updated_at = NOW() WHERE id = :tid',
                ['st' => $fallbackStatus, 'tid' => $ticketId]
            );
        }

        // If staff posted a customer-visible reply, notify customer via dashboard + email from support@hambaktech.com.ng
        if ($isAdmin && !$isInternalNote && $ticket['user_id'] !== $user['id']) {
            $this->db->execute(
                'INSERT INTO notifications (id, user_id, title, message, type, is_read, created_at)
                 VALUES (:id, :uid, :title, :msg, "info", 0, NOW())',
                [
                    'id' => Security::generateUuid(),
                    'uid' => $ticket['user_id'],
                    'title' => "Support Update on Ticket {$ticketId}",
                    'msg' => "A support agent replied to your ticket '{$ticket['subject']}': " . substr($message, 0, 100) . '...',
                ]
            );

            try {
                $cust = $this->db->fetchOne('SELECT email, full_name FROM users WHERE id = :uid', ['uid' => $ticket['user_id']]);
                if ($cust && !empty($cust['email'])) {
                    $mailer = new MailService();
                    $safeName = htmlspecialchars((string)($cust['full_name'] ?: 'Valued Customer'), ENT_QUOTES, 'UTF-8');
                    $safeSubj = htmlspecialchars((string)$ticket['subject'], ENT_QUOTES, 'UTF-8');
                    $safeReply = nl2br(htmlspecialchars($message, ENT_QUOTES, 'UTF-8'));
                    $html = "<div style='font-family:Inter,Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;'>"
                        . "<h2 style='margin:0 0 12px;color:#0f172a;'>Update on Ticket {$ticketId}</h2>"
                        . "<p style='color:#334155;'>Hello <strong>{$safeName}</strong>,</p>"
                        . "<p style='color:#334155;'>Our support team has replied to your ticket <strong>{$safeSubj}</strong>:</p>"
                        . "<div style='background:#f8fafc;border-left:4px solid #059669;padding:14px;margin:14px 0;color:#1e293b;font-size:13px;'>{$safeReply}</div>"
                        . "<p style='color:#64748b;font-size:12px;'>Current status: <strong>" . strtoupper(str_replace('_', ' ', $newStatus)) . "</strong>. Log into your HAMBAKTECH dashboard or reply to this email to respond.</p></div>";
                    $mailer->send(
                        (string)$cust['email'],
                        (string)($cust['full_name'] ?: 'Customer'),
                        "Re: [{$ticketId}] {$ticket['subject']}",
                        $html,
                        null,
                        MailService::SUPPORT_OPTIONS + ['audit_action' => 'SUPPORT_STAFF_REPLY_EMAIL']
                    );
                }
            } catch (Throwable) {
            }
        } elseif (!$isAdmin) {
            // Customer replied — notify support@hambaktech.com.ng
            try {
                $mailer = new MailService();
                $safeName = htmlspecialchars((string)($user['full_name'] ?? 'Customer'), ENT_QUOTES, 'UTF-8');
                $safeReply = nl2br(htmlspecialchars($message, ENT_QUOTES, 'UTF-8'));
                $html = "<div style='font-family:Inter,Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;'>"
                    . "<h3 style='margin:0 0 8px;color:#0f172a;'>Customer Reply on {$ticketId}</h3>"
                    . "<p style='color:#334155;font-size:13px;'><strong>From:</strong> {$safeName} (" . htmlspecialchars((string)$user['email'], ENT_QUOTES, 'UTF-8') . ")</p>"
                    . "<div style='background:#f8fafc;border:1px solid #e2e8f0;padding:12px;border-radius:8px;font-size:13px;color:#334155;'>{$safeReply}</div></div>";
                $mailer->send(
                    'support@hambaktech.com.ng',
                    'HAMBAKTECH Support Team',
                    "Re: [{$ticketId}] Customer reply: {$ticket['subject']}",
                    $html,
                    null,
                    MailService::SUPPORT_OPTIONS + ['audit_action' => 'SUPPORT_CUSTOMER_REPLY_ALERT']
                );
            } catch (Throwable) {
            }
        }

        $replyRow = $this->db->fetchOne(
            'SELECT r.*, u.full_name as author_name, u.role as author_role
             FROM support_replies r
             JOIN users u ON u.id = r.user_id
             WHERE r.id = :rid',
            ['rid' => $replyId]
        );
        if ($replyRow) {
            $replyRow['is_staff'] = (bool)$replyRow['is_staff'];
            $replyRow['is_internal_note'] = (bool)($replyRow['is_internal_note'] ?? false);
        }

        if ($isAdmin) {
            try {
                $this->db->execute(
                    'INSERT INTO audit_logs (id, user_id, user_email, action, details, ip_address, created_at)
                     VALUES (:id, :uid, :email, "SUPPORT_TICKET_REPLIED", :details, :ip, NOW())',
                    [
                        'id' => Security::generateUuid(),
                        'uid' => (string)($user['id'] ?? ''),
                        'email' => (string)($user['email'] ?? ''),
                        'details' => json_encode(['ticket_id' => $ticketId, 'reply_id' => $replyId, 'internal_note' => $isInternalNote, 'new_status' => $newStatus], JSON_UNESCAPED_SLASHES),
                        'ip' => $request->getIp(),
                    ]
                );
            } catch (Throwable) {
            }
        }

        Response::success([
            'reply_id' => $replyId,
            'reply' => $replyRow,
            'status' => $newStatus,
        ], $isInternalNote ? 'Internal staff note recorded.' : 'Reply added successfully.');
    }

    /**
     * 5. GET /api/admin/support/tickets (Admin ticket queue)
     */
    public function adminTickets(Request $request): void
    {
        Auth::requirePermission($request, 'support');
        $status = (string)$request->query('status', '');
        $priority = (string)$request->query('priority', '');
        $category = (string)$request->query('category', '');
        $search = trim((string)$request->query('search', ''));
        $page = max(1, (int)$request->query('page', 1));
        $limit = min(100, max(1, (int)$request->query('limit', 50)));
        $offset = ($page - 1) * $limit;

        $where = 'WHERE 1=1 ';
        $params = [];

        if (!empty($status) && $status !== 'all') {
            $where .= 'AND t.status = :st ';
            $params['st'] = $status;
        }

        if (!empty($priority) && $priority !== 'all') {
            $where .= 'AND t.priority = :prio ';
            $params['prio'] = $priority;
        }

        if (!empty($category) && $category !== 'all') {
            $where .= 'AND (t.category = :cat OR t.department = :dept) ';
            $params['cat'] = $category;
            $params['dept'] = $category;
        }

        if (!empty($search)) {
            $where .= 'AND (t.subject LIKE :q1 OR t.id LIKE :q2 OR COALESCE(t.ticket_number, "") LIKE :q3 OR u.full_name LIKE :q4 OR u.email LIKE :q5) ';
            $like = '%' . $search . '%';
            $params['q1'] = $like;
            $params['q2'] = $like;
            $params['q3'] = $like;
            $params['q4'] = $like;
            $params['q5'] = $like;
        }

        $totalRow = $this->db->fetchOne(
            'SELECT COUNT(*) as total FROM support_tickets t JOIN users u ON u.id = t.user_id ' . $where,
            $params
        );
        $totalMatched = (int)($totalRow['total'] ?? 0);

        $sql = 'SELECT t.*, u.full_name as customer_name, u.email as customer_email, u.phone_number as customer_phone,
                       a.full_name as assigned_to_name, a.email as assigned_to_email,
                       (SELECT COUNT(*) FROM support_replies r WHERE r.ticket_id = t.id) as reply_count,
                       (SELECT r.created_at FROM support_replies r WHERE r.ticket_id = t.id ORDER BY r.created_at DESC LIMIT 1) as last_reply_at
                FROM support_tickets t
                JOIN users u ON u.id = t.user_id
                LEFT JOIN users a ON a.id = t.assigned_to ' . $where . '
                ORDER BY FIELD(t.priority, "urgent", "high", "medium", "low"), t.updated_at DESC
                LIMIT ' . $limit . ' OFFSET ' . $offset;

        $tickets = $this->db->fetchAll($sql, $params);
        foreach ($tickets as &$t) {
            $t = $this->normalizeTicketRow($t);
            $t['assigned_to_name'] = $t['assigned_to_name'] ?: null;
        }

        // Authorized support staff list for assignment dropdowns
        $staffAgents = [];
        try {
            $staffAgents = $this->db->fetchAll(
                'SELECT id, full_name, email, role FROM users
                 WHERE status = "active" AND role IN ("support", "staff", "manager", "admin", "superadmin")
                 ORDER BY full_name ASC LIMIT 100'
            );
        } catch (Throwable) {
        }

        // Accurate non-double-counted metrics
        $counts = $this->db->fetchOne(
            'SELECT 
                COUNT(*) as total,
                SUM(CASE WHEN status = "open" THEN 1 ELSE 0 END) as `open`,
                SUM(CASE WHEN status = "pending" THEN 1 ELSE 0 END) as `pending`,
                SUM(CASE WHEN status = "in_progress" THEN 1 ELSE 0 END) as `in_progress`,
                SUM(CASE WHEN status = "waiting_customer" THEN 1 ELSE 0 END) as `waiting_customer`,
                SUM(CASE WHEN status = "resolved" THEN 1 ELSE 0 END) as `resolved`,
                SUM(CASE WHEN status = "closed" THEN 1 ELSE 0 END) as `closed`,
                SUM(CASE WHEN priority = "urgent" AND status != "closed" THEN 1 ELSE 0 END) as `urgent`,
                SUM(CASE WHEN (assigned_to IS NULL OR assigned_to = "") AND status != "closed" THEN 1 ELSE 0 END) as `unassigned`
             FROM support_tickets'
        );

        Response::success([
            'tickets' => $tickets,
            'staff_agents' => $staffAgents,
            'pagination' => [
                'page' => $page,
                'limit' => $limit,
                'total' => $totalMatched,
                'total_pages' => max(1, (int)ceil($totalMatched / max(1, $limit))),
            ],
            'metrics' => [
                'total' => (int)($counts['total'] ?? 0),
                'open' => (int)($counts['open'] ?? 0),
                'pending' => (int)($counts['pending'] ?? 0),
                'in_progress' => (int)($counts['in_progress'] ?? 0),
                'waiting_customer' => (int)($counts['waiting_customer'] ?? 0),
                'resolved' => (int)($counts['resolved'] ?? 0),
                'closed' => (int)($counts['closed'] ?? 0),
                'urgent' => (int)($counts['urgent'] ?? 0),
                'unassigned' => (int)($counts['unassigned'] ?? 0),
            ],
        ]);
    }

    /**
     * 6. PUT/POST /api/admin/support/tickets/:id/status (Update ticket status/priority/assignee)
     */
    public function updateStatus(Request $request, array $params): void
    {
        $actor = Auth::requirePermission($request, 'support');
        $ticketId = trim((string)($params['id'] ?? ''));
        $existing = $this->db->fetchOne('SELECT id, status, priority, assigned_to FROM support_tickets WHERE id = :tid LIMIT 1', ['tid' => $ticketId]);
        if (!$existing) {
            Response::error('Support ticket not found.', 404);
            return;
        }

        $status = $request->input('status');
        $priority = $request->input('priority');
        $assignedTo = $request->input('assigned_to');

        $sets = ['updated_at = NOW()'];
        $sqlParams = ['tid' => $ticketId];
        $assignedName = null;

        if ($status !== null && $status !== '') {
            $statusNorm = strtolower(trim((string)$status));
            if (!in_array($statusNorm, ['open', 'pending', 'in_progress', 'waiting_customer', 'resolved', 'closed'], true)) {
                Response::error('Invalid ticket status.', 422);
                return;
            }
            $sets[] = 'status = :st';
            $sqlParams['st'] = $statusNorm;
        }

        if ($priority !== null && $priority !== '') {
            $prioNorm = strtolower(trim((string)$priority));
            if (!in_array($prioNorm, ['low', 'medium', 'high', 'urgent'], true)) {
                Response::error('Invalid ticket priority.', 422);
                return;
            }
            $sets[] = 'priority = :prio';
            $sqlParams['prio'] = $prioNorm;
        }

        if ($assignedTo !== null) {
            $assigneeId = trim((string)$assignedTo);
            if ($assigneeId === '') {
                $sets[] = 'assigned_to = NULL';
            } else {
                $staff = $this->db->fetchOne(
                    'SELECT id, full_name, role FROM users WHERE id = :aid AND status = "active" AND role IN ("support", "staff", "manager", "admin", "superadmin") LIMIT 1',
                    ['aid' => $assigneeId]
                );
                if (!$staff) {
                    Response::error('Invalid assignee: ticket can only be assigned to active authorized support staff.', 422);
                    return;
                }
                $sets[] = 'assigned_to = :assignee';
                $sqlParams['assignee'] = $assigneeId;
                $assignedName = (string)($staff['full_name'] ?? '');
            }
        }

        if (count($sets) === 1) {
            Response::error('No valid ticket update fields provided.', 422);
            return;
        }

        try {
            $this->db->execute(
                'UPDATE support_tickets SET ' . implode(', ', $sets) . ' WHERE id = :tid',
                $sqlParams
            );
        } catch (Throwable $e) {
            Response::error('Failed to update support ticket: ' . $e->getMessage(), 500);
            return;
        }

        try {
            $this->db->execute(
                'INSERT INTO audit_logs (id, user_id, user_email, action, details, ip_address, created_at)
                 VALUES (:id, :uid, :email, "SUPPORT_TICKET_UPDATED", :details, :ip, NOW())',
                [
                    'id' => Security::generateUuid(),
                    'uid' => (string)($actor['id'] ?? ''),
                    'email' => (string)($actor['email'] ?? ''),
                    'details' => json_encode([
                        'ticket_id' => $ticketId,
                        'status' => $sqlParams['st'] ?? $existing['status'],
                        'priority' => $sqlParams['prio'] ?? $existing['priority'],
                        'assigned_to' => array_key_exists('assignee', $sqlParams) ? $sqlParams['assignee'] : ($assignedTo === '' ? null : $existing['assigned_to']),
                    ], JSON_UNESCAPED_SLASHES),
                    'ip' => $request->getIp(),
                ]
            );
        } catch (Throwable) {
        }

        Response::success([
            'status' => $sqlParams['st'] ?? $existing['status'],
            'priority' => $sqlParams['prio'] ?? $existing['priority'],
            'assigned_to' => array_key_exists('assignee', $sqlParams) ? $sqlParams['assignee'] : ($assignedTo === '' ? null : $existing['assigned_to']),
            'assigned_to_name' => $assignedName,
        ], "Ticket {$ticketId} updated successfully.");
    }

    /**
     * 7. DELETE /api/admin/support/tickets/:id (Controlled archival — preserves ticket & reply audit history)
     */
    public function deleteTicket(Request $request, array $params): void
    {
        $actor = Auth::requirePermission($request, 'support');
        $ticketId = trim((string)($params['id'] ?? ''));

        $ticket = $this->db->fetchOne('SELECT id, subject, status FROM support_tickets WHERE id = :tid', ['tid' => $ticketId]);
        if (!$ticket) {
            Response::error('Support ticket not found.', 404);
            return;
        }

        $this->db->execute('UPDATE support_tickets SET status = "closed", updated_at = NOW() WHERE id = :tid', ['tid' => $ticketId]);

        try {
            $this->db->execute(
                'INSERT INTO audit_logs (id, user_id, user_email, action, details, ip_address, created_at)
                 VALUES (:id, :uid, :email, "SUPPORT_TICKET_ARCHIVED", :details, :ip, NOW())',
                [
                    'id' => Security::generateUuid(),
                    'uid' => (string)($actor['id'] ?? ''),
                    'email' => (string)($actor['email'] ?? ''),
                    'details' => json_encode(['ticket_id' => $ticketId, 'previous_status' => $ticket['status'], 'preserved_replies' => true], JSON_UNESCAPED_SLASHES),
                    'ip' => $request->getIp(),
                ]
            );
        } catch (Throwable) {
        }

        Response::success([
            'archived_id' => $ticketId,
            'deleted_id' => $ticketId,
            'status' => 'closed',
            'history_preserved' => true,
        ], "Support ticket {$ticketId} archived and closed. Reply history preserved.");
    }

    /**
     * 8. POST /api/support/assistant/message (Public-safe customer support assistant)
     */
    public function assistantMessage(Request $request): void
    {
        $user = Auth::user($request);
        $res = \HambakTech\Services\CustomerSupportAssistantService::answerMessage($this->db, $user, $request);
        if (empty($res['ok'])) {
            Response::error((string)($res['error'] ?? 'Unable to answer right now.'), (int)($res['status'] ?? 400));
            return;
        }
        unset($res['ok']);
        Response::success($res);
    }

    /**
     * 9. POST /api/support/assistant/escalate (Escalate chat to human support ticket / alert)
     */
    public function assistantEscalate(Request $request): void
    {
        $user = Auth::user($request);
        $res = \HambakTech\Services\CustomerSupportAssistantService::escalateToHuman($this->db, $user, $request);
        if (empty($res['ok'])) {
            Response::error((string)($res['error'] ?? 'Unable to escalate request right now.'), (int)($res['status'] ?? 400));
            return;
        }
        $status = (int)($res['status'] ?? 201);
        $msg = (string)($res['message'] ?? 'Escalated to human support.');
        unset($res['ok'], $res['status']);
        Response::success($res, $msg, $status);
    }
}
