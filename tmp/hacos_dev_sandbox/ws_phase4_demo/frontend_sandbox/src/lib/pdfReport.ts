/**
 * @file pdfReport.ts
 * Clean Verification Report Extraction & Authentic PDF Generator
 * Uses actual returned identity fields only (never fabricates fallback citizen data)
 * and renders a structured HAMBAKTECH Verification Report PDF when provider PDF is absent.
 */

import { jsPDF } from 'jspdf';

export interface NormalizedIdentityReport {
  firstName: string | null;
  middleName: string | null;
  surname: string | null;
  fullName: string | null;
  nin: string | null;
  bvn: string | null;
  isBvnReport: boolean;
  dateOfBirth: string | null;
  gender: string | null;
  phoneNumber: string | null;
  email: string | null;
  address: string | null;
  state: string | null;
  lga: string | null;
  nationality: string | null;
  trackingId: string | null;
  enrollmentBank: string | null;
  enrollmentBranch: string | null;
  levelOfAccount: string | null;
  watchListed: string | null;
  maritalStatus: string | null;
  nameOnCard: string | null;
  registrationDate: string | null;
  photo: string | null;
  pdfBase64: string | null;
  pdfUrl: string | null;
  previewUrl: string | null;
  hasOriginalPdf: boolean;
  hasResultDocument: boolean;
  isProviderIssued: boolean;
  fulfilmentMode: string;
  reference: string;
  verifiedAt: string;
  status: string;
  slipTypeName: string;
}

function cleanField(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  if (s === '' || s.toLowerCase() === 'null' || s.toLowerCase() === 'undefined') return null;
  return s;
}

export function extractVerificationReport(record: any): NormalizedIdentityReport {
  const raw = record?.data || record?.result || record || {};
  const level1 =
    raw?.data && typeof raw.data === 'object' && !Array.isArray(raw.data)
      ? { ...raw, ...raw.data }
      : raw;
  const nested =
    level1?.user_data && typeof level1.user_data === 'object' && !Array.isArray(level1.user_data)
      ? { ...level1, ...level1.user_data }
      : level1?.data && typeof level1.data === 'object' && !Array.isArray(level1.data)
      ? { ...level1, ...level1.data }
      : level1;

  const firstName = cleanField(nested.firstname ?? nested.firstName ?? nested.first_name);
  const middleName = cleanField(nested.middlename ?? nested.middleName ?? nested.middle_name);
  const surname = cleanField(nested.surname ?? nested.lastName ?? nested.last_name ?? nested.lastname);
  const fullNameParts = [firstName, middleName, surname].filter(Boolean);
  const fullName =
    fullNameParts.length > 0
      ? fullNameParts.join(' ')
      : cleanField(nested.full_name ?? nested.fullName ?? nested.nameOnCard ?? nested.name_on_card);

  const serviceKeyLower = String(record?.service_key ?? '').toLowerCase();
  const typeLower = String(record?.type ?? '').toLowerCase();

  const rawNin = cleanField(
    nested.nin ??
      nested.NIN ??
      (serviceKeyLower.includes('nin') && !serviceKeyLower.includes('bvn') ? record?.search_value : null)
  );
  const rawBvn = cleanField(
    nested.bvn ??
      nested.BVN ??
      (serviceKeyLower.startsWith('bvn') || typeLower.includes('bvn')
        ? nested.idNumber ?? (serviceKeyLower !== 'bvn_retrieval' ? record?.search_value : null)
        : null)
  );
  const isBvnReport = Boolean(
    serviceKeyLower.startsWith('bvn') ||
      typeLower === 'bvn' ||
      typeLower.includes('bvn') ||
      (!serviceKeyLower.includes('nin') && !typeLower.includes('nin') && rawBvn)
  );

  // Strict domain separation: BVN reports never display NIN; NIN reports never display BVN banking fields
  const bvn = isBvnReport ? rawBvn : null;
  const nin = isBvnReport ? null : rawNin;

  const dateOfBirth = cleanField(
    nested.birthdate ?? nested.birthDate ?? nested.birthday ?? nested.dateOfBirth ?? nested.date_of_birth ?? nested.dob
  );
  const gender = cleanField(nested.gender ?? nested.sex);
  const phoneNumber = cleanField(
    nested.telephoneno ??
      nested.telephoneNo ??
      nested.phone ??
      nested.phoneNumber ??
      nested.phoneNumber1 ??
      nested.phone_number ??
      nested.phone_number_1 ??
      (serviceKeyLower.includes('phone') || serviceKeyLower === 'bvn_retrieval' ? record?.search_value : null)
  );
  const email = cleanField(nested.email ?? nested.emailAddress);

  const address = cleanField(
    nested.address ??
      nested.residence_address ??
      nested.residential_address ??
      nested.residentialAddress ??
      nested.residence_AdressLine1
  );
  const state = cleanField(
    nested.residence_state ??
      nested.state_of_residence ??
      nested.stateOfResidence ??
      nested.state ??
      nested.state_of_origin ??
      nested.stateOfOrigin
  );
  const lga = cleanField(
    nested.residence_lga ??
      nested.lga_of_residence ??
      nested.lgaOfResidence ??
      nested.lga ??
      nested.lga_of_origin ??
      nested.lgaOfOrigin
  );
  const nationality = cleanField(nested.nationality ?? nested.birthcountry ?? nested.country);
  const trackingId = isBvnReport ? null : cleanField(nested.tracking_id ?? nested.trackingId);

  const enrollmentBank = isBvnReport ? cleanField(nested.enrollment_bank ?? nested.enrollmentBank) : null;
  const enrollmentBranch = isBvnReport ? cleanField(nested.enrollment_branch ?? nested.enrollmentBranch) : null;
  const levelOfAccount = isBvnReport ? cleanField(nested.level_of_account ?? nested.levelOfAccount) : null;
  const watchListed = isBvnReport ? cleanField(nested.watch_listed ?? nested.watchListed ?? nested.watchlisted) : null;
  const maritalStatus = cleanField(nested.marital_status ?? nested.maritalStatus);
  const nameOnCard = isBvnReport ? cleanField(nested.name_on_card ?? nested.nameOnCard) : null;
  const registrationDate = isBvnReport ? cleanField(nested.registration_date ?? nested.registrationDate) : null;

  let photo = cleanField(nested.photo ?? nested.base64Image ?? nested.image ?? nested.avatar);
  if (photo) {
    const isUrlOrAsset =
      photo.startsWith('data:') ||
      photo.startsWith('http://') ||
      photo.startsWith('https://') ||
      photo.startsWith('/assets/') ||
      photo.startsWith('/uploads/');
    if (!isUrlOrAsset) {
      const mime = photo.startsWith('iVBOR') ? 'image/png' : 'image/jpeg';
      photo = `data:${mime};base64,${photo}`;
    }
  }

  const pdfBase64 = cleanField(
    nested.pdf_base64 ?? record?.pdf_base64 ?? record?.result?.pdf_base64 ?? record?.data?.pdf_base64
  );
  let pdfUrl = cleanField(
    record?.result_document?.download_url ??
      record?.result_document?.file_url ??
      nested.pdf_url ??
      record?.pdf_url ??
      record?.result?.pdf_url ??
      record?.data?.pdf_url
  );
  const recordIdClean = cleanField(record?.id ?? record?.recordId ?? record?.verification_id);
  const hasResultDocument = Boolean(
    record?.has_result_document ||
      record?.result_document?.file_url ||
      record?.result_document?.download_url
  );
  const hasOriginalPdf = Boolean(pdfBase64 || pdfUrl || record?.has_original_pdf || hasResultDocument);
  if (!pdfUrl && hasOriginalPdf && recordIdClean) {
    pdfUrl = `/api/verification/record/${encodeURIComponent(recordIdClean)}/pdf?download=1`;
  }
  const previewUrl =
    cleanField(record?.result_document?.preview_url) ||
    (pdfUrl
      ? pdfUrl.startsWith('/api/')
        ? pdfUrl.replace(/([?&])download=1(&|$)/, '$1').replace(/[?&]$/, '')
        : pdfUrl
      : null);
  const fulfilmentMode = cleanField(record?.fulfilment_mode) || 'provider_instant';
  const isProviderIssued =
    record?.result_document?.is_provider_issued !== undefined
      ? Boolean(record.result_document.is_provider_issued)
      : fulfilmentMode !== 'internal_manual';

  const reference = cleanField(record?.reference ?? nested.reference) || 'N/A';
  const rawDate = cleanField(record?.verified_at ?? record?.created_at ?? nested.verified_at);
  const verifiedAt = rawDate
    ? new Date(rawDate).toLocaleString('en-NG', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : new Date().toLocaleString('en-NG');

  const status = cleanField(record?.status) || 'VERIFIED';
  const SLIP_CODE_LABELS: Record<string, string> = {
    ninBasic: 'Basic NIN Slip',
    ninRegular: 'Regular NIN Slip',
    ninStandard: 'Standard NIN Slip',
    ninPremium: 'Premium NIN Slip',
    ninVnin: 'vNIN Verification Slip',
    ninSpecial: 'Special NIN Slip',
    bvnBasic: 'Basic BVN Slip',
    bvnPremium: 'Premium BVN Slip',
    bvnAdvanced: 'Advanced BVN Slip',
    plasticBvn: 'Plastic BVN Slip',
    bankBvn: 'Bank Standard BVN Slip',
  };
  const rawSlipName = cleanField(record?.slip_name);
  const rawSlipCode = cleanField(record?.slip_type ?? nested.slip_type);
  const mappedFromCode = rawSlipCode && SLIP_CODE_LABELS[rawSlipCode] ? SLIP_CODE_LABELS[rawSlipCode] : rawSlipCode;
  const rawSlipType = rawSlipName || mappedFromCode;
  const slipTypeName =
    rawSlipType &&
    !(isBvnReport && rawSlipType.toLowerCase().startsWith('nin')) &&
    !(!isBvnReport && rawSlipType.toLowerCase().includes('bvn'))
      ? rawSlipType
      : isBvnReport
      ? 'BVN Verification Report'
      : 'NIN Verification Report';

  return {
    firstName,
    middleName,
    surname,
    fullName,
    nin,
    bvn,
    isBvnReport,
    dateOfBirth,
    gender,
    phoneNumber,
    email,
    address,
    state,
    lga,
    nationality,
    trackingId,
    enrollmentBank,
    enrollmentBranch,
    levelOfAccount,
    watchListed,
    maritalStatus,
    nameOnCard,
    registrationDate,
    photo,
    pdfBase64,
    pdfUrl,
    previewUrl,
    hasOriginalPdf,
    hasResultDocument,
    isProviderIssued,
    fulfilmentMode,
    reference,
    verifiedAt,
    status: status.toUpperCase(),
    slipTypeName,
  };
}

async function resolvePhotoForPdf(src: string | null): Promise<{ dataUrl: string; format: 'PNG' | 'JPEG' | 'WEBP' } | null> {
  if (!src) return null;
  if (src.startsWith('data:image/')) {
    const fmt = src.includes('image/png') ? 'PNG' : src.includes('image/webp') ? 'WEBP' : 'JPEG';
    return { dataUrl: src, format: fmt };
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const resp = await fetch(src, { signal: controller.signal });
    clearTimeout(timer);
    if (!resp.ok) return null;
    const blob = await resp.blob();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Image read failed'));
      reader.readAsDataURL(blob);
    });
    if (!dataUrl.startsWith('data:image/')) return null;
    const fmt = dataUrl.includes('image/png') ? 'PNG' : dataUrl.includes('image/webp') ? 'WEBP' : 'JPEG';
    return { dataUrl, format: fmt };
  } catch {
    return null;
  }
}

function decodeBase64PdfToBlob(rawBase64: string): Blob {
  const cleanBase64 = rawBase64.replace(/^data:application\/pdf;base64,/i, '').replace(/\s+/g, '');
  const byteCharacters = atob(cleanBase64);
  const byteArray = new Uint8Array(byteCharacters.length);
  for (let i = 0; i < byteCharacters.length; i++) {
    byteArray[i] = byteCharacters.charCodeAt(i);
  }
  const head = String.fromCharCode(...Array.from(byteArray.slice(0, 12)));
  if (!head.includes('%PDF-')) {
    throw new Error('Provider returned an invalid or corrupted PDF slip payload.');
  }
  return new Blob([byteArray], { type: 'application/pdf' });
}

async function fetchAuthenticatedOfficialPdfBlob(url: string): Promise<Blob> {
  const token = typeof window !== 'undefined' ? localStorage.getItem('hambaktech_auth_token') : null;
  const resp = await fetch(url, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!resp.ok) {
    let errMsg = `Failed to retrieve official PDF (${resp.status}).`;
    try {
      const errJson = await resp.json();
      if (errJson?.message) errMsg = String(errJson.message);
    } catch {
      // keep status message
    }
    throw new Error(errMsg);
  }
  const contentType = (resp.headers.get('Content-Type') || '').toLowerCase();
  const buf = await resp.arrayBuffer();
  const head = new TextDecoder('latin1').decode(new Uint8Array(buf.slice(0, 16)));
  if ((!contentType.includes('pdf') && !head.includes('%PDF-')) || buf.byteLength < 64) {
    throw new Error('Server did not return a valid PDF document.');
  }
  return new Blob([buf], { type: 'application/pdf' });
}

export async function fetchVerificationPdfBlobUrl(record: any): Promise<{
  blobUrl: string;
  isProviderIssued: boolean;
}> {
  const report = extractVerificationReport(record);
  const targetUrl = report.previewUrl || report.pdfUrl;
  if (targetUrl) {
    if (targetUrl.startsWith('/api/')) {
      const blob = await fetchAuthenticatedOfficialPdfBlob(targetUrl);
      return {
        blobUrl: URL.createObjectURL(blob),
        isProviderIssued: report.isProviderIssued,
      };
    }
    return {
      blobUrl: targetUrl,
      isProviderIssued: report.isProviderIssued,
    };
  }
  if (report.pdfBase64) {
    const blob = decodeBase64PdfToBlob(report.pdfBase64);
    return {
      blobUrl: URL.createObjectURL(blob),
      isProviderIssued: report.isProviderIssued,
    };
  }
  throw new Error('No official PDF document is available for this verification record yet.');
}

export async function printOfficialPdf(
  record: any,
  existingBlobUrl?: string | null
): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    throw new Error('Printing is only supported in a browser window.');
  }

  let targetBlobUrl = existingBlobUrl && existingBlobUrl.startsWith('blob:') ? existingBlobUrl : null;
  let ownsBlobUrl = false;

  if (!targetBlobUrl) {
    const res = await fetchVerificationPdfBlobUrl(record);
    targetBlobUrl = res.blobUrl;
    ownsBlobUrl = res.blobUrl.startsWith('blob:');
  }

  await new Promise<void>((resolve, reject) => {
    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '1px';
    iframe.style.height = '1px';
    iframe.style.opacity = '0';
    iframe.style.border = '0';
    iframe.style.pointerEvents = 'none';

    let settled = false;
    const cleanup = () => {
      try {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      } catch {
        // ignore
      }
      if (ownsBlobUrl && targetBlobUrl) {
        try {
          URL.revokeObjectURL(targetBlobUrl);
        } catch {
          // ignore
        }
      }
    };

    const triggerPrint = () => {
      if (settled) return;
      settled = true;
      try {
        const win = iframe.contentWindow;
        if (!win) {
          throw new Error('Unable to access PDF print frame.');
        }
        win.focus();
        win.print();
        window.setTimeout(cleanup, 60000);
        resolve();
      } catch (err) {
        cleanup();
        reject(err instanceof Error ? err : new Error('Failed to open PDF print dialog.'));
      }
    };

    iframe.onload = () => {
      window.setTimeout(triggerPrint, 250);
    };
    iframe.onerror = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Failed to load the official PDF document for printing.'));
    };

    iframe.src = targetBlobUrl as string;
    document.body.appendChild(iframe);

    // Fallback in case browser does not fire onload reliably for blob PDFs
    window.setTimeout(() => {
      if (!settled) {
        triggerPrint();
      }
    }, 1800);
  });
}

export async function downloadVerificationReportPdf(
  record: any,
  companyName: string = 'HAMBAK TECH & SERVICES',
  options?: { allowGeneratedSummaryFallback?: boolean }
): Promise<'original_provider_pdf' | 'generated_report_pdf'> {
  const report = extractVerificationReport(record);

  if (report.pdfUrl) {
    const filename = `${report.isBvnReport ? 'HAMBAKTECH_ORIGINAL_BVN_SLIP_' : 'HAMBAKTECH_ORIGINAL_NIN_SLIP_'}${report.bvn || report.nin || report.reference}.pdf`;
    if (report.pdfUrl.startsWith('/api/')) {
      const blob = await fetchAuthenticatedOfficialPdfBlob(report.pdfUrl);
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 3000);
      return 'original_provider_pdf';
    } else {
      const a = document.createElement('a');
      a.href = report.pdfUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      return 'original_provider_pdf';
    }
  }

  if (report.pdfBase64) {
    const blob = decodeBase64PdfToBlob(report.pdfBase64);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${report.isBvnReport ? 'HAMBAKTECH_ORIGINAL_BVN_SLIP_' : 'HAMBAKTECH_ORIGINAL_NIN_SLIP_'}${report.bvn || report.nin || report.reference}.pdf`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 2500);
    return 'original_provider_pdf';
  }

  // Strictly block silent fallback to unbranded/manual jsPDF on automated provider NIN orders
  // or any record expected to carry an official PDF slip.
  if (report.hasOriginalPdf || !report.isBvnReport || !options?.allowGeneratedSummaryFallback) {
    throw new Error(
      'Official provider PDF slip is not yet available for this verification record. Please refresh status or contact support if retrieval failed.'
    );
  }

  // Generate clean HAMBAKTECH Verification Report PDF using jsPDF (only when explicitly allowed for non-NIN summary records)
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  let y = 18;

  // Header Banner
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 34, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(companyName.toUpperCase(), 15, 15);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(148, 163, 184);
  doc.text(
    report.isBvnReport ? 'BANK VERIFICATION NUMBER (BVN) REPORT' : 'NATIONAL IDENTITY (NIN) VERIFICATION REPORT',
    15,
    22
  );
  doc.setFontSize(8.5);
  doc.text(`Format: ${report.slipTypeName}   |   Status: ${report.status}`, 15, 28);

  y = 44;

  // Metadata Box
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(15, y, pageWidth - 30, 18, 2, 2, 'FD');
  doc.setTextColor(71, 85, 105);
  doc.setFontSize(8);
  doc.setFont('helvetica', 'bold');
  doc.text('TRANSACTION REFERENCE', 20, y + 6);
  doc.text('VERIFICATION DATE', 110, y + 6);
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(10);
  doc.text(report.reference, 20, y + 13);
  doc.text(report.verifiedAt, 110, y + 13);

  y += 26;

  // Photograph (if returned as data URI or loadable URL)
  let textStartX = 15;
  const resolvedPhoto = await resolvePhotoForPdf(report.photo);
  if (resolvedPhoto) {
    try {
      doc.setDrawColor(203, 213, 225);
      doc.roundedRect(15, y, 36, 44, 2, 2, 'S');
      doc.addImage(resolvedPhoto.dataUrl, resolvedPhoto.format, 16, y + 1, 34, 42);
      textStartX = 58;
    } catch (imgErr) {
      console.warn('Could not embed photo into PDF:', imgErr);
    }
  }

  // Identity Fields (only actual returned fields)
  const rawFields: Array<[string, string | null]> = [
    ['First Name', report.firstName],
    ['Middle Name', report.middleName],
    ['Surname', report.surname],
    ['Bank Verification Number (BVN)', report.bvn],
    ['National Identity Number (NIN)', report.nin],
    ['Date of Birth', report.dateOfBirth],
    ['Gender', report.gender],
    ['Phone Number', report.phoneNumber],
    ['Email Address', report.email],
    ['Residential Address', [report.address, report.lga, report.state].filter(Boolean).join(', ') || null],
    ['Nationality', report.nationality],
    ['Enrollment Bank', report.enrollmentBank],
    ['Enrollment Branch', report.enrollmentBranch],
    ['Account Level', report.levelOfAccount],
    ['Watchlisted', report.watchListed],
    ['Marital Status', report.maritalStatus],
    ['Name on Card', report.nameOnCard],
    ['Registration Date', report.registrationDate],
    ['Tracking Reference', report.trackingId],
  ];
  const fields = rawFields.filter((entry): entry is [string, string] => Boolean(entry[1]));

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(report.isBvnReport ? 'Verified BVN Identity Summary' : 'Verified NIN Identity Summary', textStartX, y + 4);
  let fieldY = y + 12;

  fields.forEach(([label, value], index) => {
    const startX = index < 4 ? textStartX : 15;
    if (index === 4 && textStartX > 15) {
      fieldY = Math.max(fieldY, y + 50);
    }
    if (fieldY > 250) {
      doc.addPage();
      fieldY = 20;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(label.toUpperCase(), startX, fieldY);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    const wrapped = doc.splitTextToSize(value, pageWidth - startX - 15);
    doc.text(wrapped, startX, fieldY + 5);
    fieldY += 5 + wrapped.length * 5 + 3;
  });

  // Verification Disclaimer Footer
  const footerY = 266;
  doc.setDrawColor(226, 232, 240);
  doc.line(15, footerY - 4, pageWidth - 15, footerY - 4);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text('IMPORTANT NOTICE & VERIFICATION DISCLAIMER', 15, footerY);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  const authorityText = report.isBvnReport
    ? 'official banking credentials issued directly by the Central Bank of Nigeria (CBN) or NIBSS.'
    : 'an official government-issued ID card or certificate issued directly by the National Identity Management Commission (NIMC).';
  const disclaimer = doc.splitTextToSize(
    `This document is an automated verification report generated by ${companyName} based on authorized identity registry query results at the timestamp indicated above. It serves strictly as a digital verification record for business/KYC reference and does NOT replace ${authorityText}`,
    pageWidth - 30
  );
  doc.text(disclaimer, 15, footerY + 5);

  doc.save(`${report.isBvnReport ? 'HAMBAKTECH_BVN_REPORT_' : 'HAMBAKTECH_NIN_REPORT_'}${report.bvn || report.nin || report.reference}.pdf`);
  return 'generated_report_pdf';
}
