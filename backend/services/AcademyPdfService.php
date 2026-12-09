<?php
/**
 * @file AcademyPdfService.php
 * Pure-PHP Spec-Compliant PDF 1.4 Generator for HTDA Official Certificates & Tuition Receipts.
 * Zero external library dependencies; uses Helvetica & Helvetica-Bold base-14 fonts with WinAnsi sanitization.
 */

declare(strict_types=1);

namespace HambakTech\Services;

class AcademyPdfService
{
    private static function pdfEscape(string $text): string
    {
        // Normalize UTF-8 currency/punctuation into clean WinAnsi-safe ASCII strings
        $replacements = [
            '₦' => 'NGN ',
            '—' => '-',
            '–' => '-',
            '’' => "'",
            '‘' => "'",
            '“' => '"',
            '”' => '"',
            '•' => '*',
            '·' => '|',
        ];
        $clean = strtr($text, $replacements);
        $clean = preg_replace('/[^\x20-\x7E]/', ' ', $clean) ?? '';
        return str_replace(['\\', '(', ')'], ['\\\\', '\\(', '\\)'], $clean);
    }

    private static function wrapLines(string $text, int $maxChars): array
    {
        $words = preg_split('/\s+/', trim($text)) ?: [];
        $lines = [];
        $cur = '';
        foreach ($words as $w) {
            if ($cur === '') {
                $cur = $w;
            } elseif (strlen($cur) + 1 + strlen($w) <= $maxChars) {
                $cur .= ' ' . $w;
            } else {
                $lines[] = $cur;
                $cur = $w;
            }
        }
        if ($cur !== '') {
            $lines[] = $cur;
        }
        return $lines;
    }

    private static function buildSinglePagePdf(float $width, float $height, string $contentStream): string
    {
        $objects = [];
        $objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
        $objects[2] = '<< /Type /Pages /Kids [3 0 R] /Count 1 >>';
        $objects[3] = sprintf(
            '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 %.2F %.2F] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>',
            $width,
            $height
        );
        $objects[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
        $objects[5] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
        $objects[6] = "<< /Length " . strlen($contentStream) . " >>\nstream\n" . $contentStream . "\nendstream";

        $pdf = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
        $offsets = [0 => 0];
        foreach ($objects as $id => $body) {
            $offsets[$id] = strlen($pdf);
            $pdf .= "{$id} 0 obj\n{$body}\nendobj\n";
        }
        $xrefOffset = strlen($pdf);
        $pdf .= "xref\n0 " . (count($objects) + 1) . "\n";
        $pdf .= "0000000000 65535 f \n";
        for ($i = 1; $i <= count($objects); $i++) {
            $pdf .= sprintf("%010d 00000 n \n", $offsets[$i]);
        }
        $pdf .= "trailer\n<< /Size " . (count($objects) + 1) . " /Root 1 0 R >>\n";
        $pdf .= "startxref\n{$xrefOffset}\n%%EOF\n";

        return $pdf;
    }

    private static function textCmd(string $font, float $size, float $x, float $y, string $text, float $r = 0.06, float $g = 0.09, float $b = 0.16): string
    {
        $esc = self::pdfEscape($text);
        return sprintf(
            "BT /%s %.2F Tf %.3F %.3F %.3F rg 1 0 0 1 %.2F %.2F Tm (%s) Tj ET\n",
            $font,
            $size,
            $r,
            $g,
            $b,
            $x,
            $y,
            $esc
        );
    }

    private static function centerTextCmd(string $font, float $size, float $pageWidth, float $y, string $text, float $r = 0.06, float $g = 0.09, float $b = 0.16): string
    {
        // Approximate Helvetica glyph width ~0.52 * size for bold, ~0.48 * size for regular
        $factor = $font === 'F2' ? 0.52 : 0.48;
        $estWidth = strlen(self::pdfEscape($text)) * $size * $factor;
        $x = max(36.0, ($pageWidth - $estWidth) / 2.0);
        return self::textCmd($font, $size, $x, $y, $text, $r, $g, $b);
    }

    /**
     * Generates a landscape A4 official HAMBAK Tech Academy Completion Certificate PDF.
     */
    public static function generateCertificatePdf(array $cert, array $settings): string
    {
        $w = 841.89;
        $h = 595.28;
        $s = '';

        // Outer cream background card & double deep-navy / amber borders
        $s .= sprintf("0.985 0.988 0.995 rg 0 0 %.2F %.2F re f\n", $w, $h);
        $s .= sprintf("0.075 0.176 0.357 RG 3 w 24 24 %.2F %.2F re S\n", $w - 48, $h - 48);
        $s .= sprintf("0.788 0.569 0.169 RG 1.4 w 33 33 %.2F %.2F re S\n", $w - 66, $h - 66);

        // Top Navy Header Band
        $s .= sprintf("0.075 0.176 0.357 rg 34 %.2F %.2F 84 re f\n", $h - 118, $w - 68);

        $academyName = strtoupper((string)($settings['academy_name'] ?? 'HAMBAK TECH ACADEMY (HTDA)'));
        $motto = (string)($settings['motto'] ?? 'Practical Digital Skills & Career Empowerment');
        $regNo = (string)($settings['business_reg_number'] ?? 'RC / BN 9016736');
        $issuerName = (string)($settings['certificate_issuer'] ?? 'Director, HAMBAK Tech Academy');
        $leadName = (string)($settings['instructor_lead'] ?? 'Academy Faculty Lead');

        $s .= self::centerTextCmd('F2', 20, $w, $h - 66, $academyName, 1.0, 1.0, 1.0);
        $s .= self::centerTextCmd('F1', 10.5, $w, $h - 86, 'Operated by HAMBAK TECH & SERVICES  |  ' . $regNo . '  |  ' . $motto, 0.85, 0.91, 0.99);

        // Certificate Title
        $s .= self::centerTextCmd('F2', 28, $w, $h - 168, 'CERTIFICATE OF COMPLETION', 0.075, 0.176, 0.357);
        $s .= self::centerTextCmd('F1', 12, $w, $h - 198, 'THIS OFFICIAL CREDENTIAL PROUDLY CERTIFIES THAT', 0.35, 0.42, 0.52);

        // Student Name
        $studentName = strtoupper((string)($cert['student_name_snapshot'] ?? 'STUDENT'));
        $s .= self::centerTextCmd('F2', 26, $w, $h - 242, $studentName, 0.06, 0.09, 0.16);
        $s .= sprintf("0.788 0.569 0.169 RG 1.5 w %.2F %.2F m %.2F %.2F l S\n", 180.0, $h - 252, $w - 180.0, $h - 252);

        // Course Description
        $s .= self::centerTextCmd('F1', 12, $w, $h - 282, 'has fulfilled all academic, practical, attendance, and assessment requirements for the programme', 0.25, 0.32, 0.42);
        $courseTitle = (string)($cert['course_title_snapshot'] ?? 'Digital Technology Training');
        $s .= self::centerTextCmd('F2', 21, $w, $h - 318, $courseTitle, 0.05, 0.32, 0.58);

        // Metrics summary strip
        $grade = (string)($cert['grade_label'] ?? 'Pass');
        $finalScore = number_format((float)($cert['final_score'] ?? 0), 1) . '%';
        $attendance = number_format((float)($cert['attendance_rate'] ?? 0), 1) . '%';
        $completion = number_format((float)($cert['completion_rate'] ?? 0), 1) . '%';
        $metricsLine = "Standing: {$grade}   |   Score: {$finalScore}   |   Attendance: {$attendance}   |   Lessons: {$completion}";
        $s .= sprintf("0.945 0.961 0.985 rg 110 %.2F %.2F 34 re f\n", $h - 372, $w - 220);
        $s .= sprintf("0.82 0.86 0.92 RG 0.8 w 110 %.2F %.2F 34 re S\n", $h - 372, $w - 220);
        $s .= self::centerTextCmd('F2', 11, $w, $h - 359, $metricsLine, 0.075, 0.176, 0.357);

        // Revoked watermark banner if revoked
        if (strtolower((string)($cert['status'] ?? 'active')) === 'revoked') {
            $s .= sprintf("0.85 0.15 0.20 rg 180 %.2F %.2F 32 re f\n", $h - 418, $w - 360);
            $s .= self::centerTextCmd('F2', 14, $w, $h - 406, 'NOTICE: CERTIFICATE REVOKED BY ACADEMY ADMINISTRATION', 1.0, 1.0, 1.0);
        }

        // Metadata & Signature Columns
        $certNo = (string)($cert['certificate_no'] ?? '');
        $stuCode = (string)($cert['student_code'] ?? '');
        $issuedDate = !empty($cert['issued_at']) ? substr((string)$cert['issued_at'], 0, 10) : date('Y-m-d');

        // Left signature line
        $s .= "0.25 0.32 0.42 RG 1 w 90 124 m 290 124 l S\n";
        $s .= self::textCmd('F2', 10.5, 90, 108, $issuerName, 0.06, 0.09, 0.16);
        $s .= self::textCmd('F1', 9.5, 90, 94, 'Authorized Academy Signatory', 0.38, 0.44, 0.53);

        // Center seal & verification box
        $s .= "0.075 0.176 0.357 RG 1 w 320 76 202 82 re S\n";
        $s .= self::centerTextCmd('F2', 9.5, $w, 142, 'OFFICIAL CREDENTIAL RECORD', 0.075, 0.176, 0.357);
        $s .= self::centerTextCmd('F2', 10.5, $w, 126, 'Cert No: ' . $certNo, 0.06, 0.09, 0.16);
        $s .= self::centerTextCmd('F1', 9.5, $w, 111, 'Student ID: ' . $stuCode, 0.25, 0.32, 0.42);
        $s .= self::centerTextCmd('F1', 9.5, $w, 96, 'Issued: ' . $issuedDate, 0.25, 0.32, 0.42);
        $s .= self::centerTextCmd('F1', 8.0, $w, 82, 'Verify: hambaktech.com.ng/#verify-student/' . $certNo, 0.05, 0.32, 0.58);

        // Right signature line
        $s .= "0.25 0.32 0.42 RG 1 w 552 124 m 752 124 l S\n";
        $s .= self::textCmd('F2', 10.5, 552, 108, $leadName, 0.06, 0.09, 0.16);
        $s .= self::textCmd('F1', 9.5, 552, 94, 'Academic & Curriculum Lead', 0.38, 0.44, 0.53);

        // Bottom address footer
        $address = (string)($settings['address'] ?? 'HAMBAK TECH & SERVICES Training Centre');
        $email = (string)($settings['contact_email'] ?? $settings['email'] ?? 'support@hambaktech.com.ng');
        $s .= self::centerTextCmd('F1', 8.5, $w, 48, $address . '  |  ' . $email, 0.42, 0.48, 0.56);

        return self::buildSinglePagePdf($w, $h, $s);
    }

    /**
     * Generates a portrait A4 Tuition Payment Receipt PDF.
     */
    public static function generateTuitionReceiptPdf(array $payment, array $invoice, array $student, array $settings): string
    {
        $w = 595.28;
        $h = 841.89;
        $s = '';

        // Top Navy Header
        $s .= sprintf("0.075 0.176 0.357 rg 0 %.2F %.2F 108 re f\n", $h - 108, $w);
        $academyName = (string)($settings['academy_name'] ?? 'HAMBAK TECH ACADEMY (HTDA)');
        $regNo = (string)($settings['business_reg_number'] ?? 'RC / BN 9016736');
        $address = (string)($settings['address'] ?? 'Lagos, Nigeria');
        $email = (string)($settings['contact_email'] ?? $settings['email'] ?? 'support@hambaktech.com.ng');

        $s .= self::textCmd('F2', 18, 42, $h - 46, strtoupper($academyName), 1.0, 1.0, 1.0);
        $s .= self::textCmd('F1', 10, 42, $h - 66, 'OFFICIAL TUITION PAYMENT RECEIPT  |  ' . $regNo, 0.85, 0.91, 0.99);
        $s .= self::textCmd('F1', 9, 42, $h - 84, $address . '  |  ' . $email, 0.78, 0.85, 0.95);

        // Status box
        $status = strtoupper((string)($payment['status'] ?? 'confirmed'));
        $s .= sprintf("0.945 0.961 0.985 rg 42 %.2F %.2F 54 re f\n", $h - 182, $w - 84);
        $s .= sprintf("0.82 0.86 0.92 RG 0.8 w 42 %.2F %.2F 54 re S\n", $h - 182, $w - 84);
        $s .= self::textCmd('F2', 12, 56, $h - 150, 'Receipt No: ' . (string)($payment['receipt_no'] ?? ''), 0.075, 0.176, 0.357);
        $s .= self::textCmd('F1', 10, 56, $h - 168, 'Payment Ref: ' . (string)($payment['payment_ref'] ?? '') . '   |   Status: ' . $status, 0.25, 0.32, 0.42);

        // Student & Course Details
        $y = $h - 224;
        $s .= self::textCmd('F2', 11.5, 42, $y, 'STUDENT & ENROLMENT DETAILS', 0.075, 0.176, 0.357);
        $s .= sprintf("0.82 0.86 0.92 RG 0.8 w 42 %.2F %.2F m %.2F l S\n", $y - 6, 42, $w - 42);
        // Clean horizontal divider without malformed path
        $s .= sprintf("0.82 0.86 0.92 RG 0.8 w 42 %.2F m %.2F %.2F l S\n", $y - 6, $w - 42, $y - 6);

        $rows = [
            ['Student Full Name', (string)($student['full_name'] ?? '')],
            ['Student ID', (string)($student['student_id'] ?? '')],
            ['Email / Phone', (string)($student['email'] ?? '') . '  /  ' . (string)($student['phone'] ?? '')],
            ['Course Programme', (string)($student['course_title'] ?? $invoice['course_title'] ?? '')],
            ['Invoice Number', (string)($invoice['invoice_no'] ?? '')],
            ['Payment Date', (string)($payment['verified_at'] ?: $payment['created_at'] ?: date('Y-m-d H:i:s'))],
            ['Payment Channel', strtoupper(str_replace('_', ' ', (string)($payment['channel'] ?? 'wallet')))],
        ];
        if (!empty($payment['gateway_reference'])) {
            $rows[] = ['Gateway Reference', (string)$payment['gateway_reference']];
        }
        if (!empty($payment['payer_name'])) {
            $rows[] = ['Payer Name', (string)$payment['payer_name']];
        }

        $y -= 26;
        foreach ($rows as [$label, $val]) {
            $s .= self::textCmd('F2', 10, 42, $y, $label . ':', 0.32, 0.38, 0.48);
            $wrapped = self::wrapLines($val !== '' ? $val : '-', 58);
            foreach ($wrapped as $idx => $line) {
                $s .= self::textCmd('F1', 10, 200, $y - ($idx * 14), $line, 0.06, 0.09, 0.16);
            }
            $y -= max(22, count($wrapped) * 14 + 8);
        }

        // Financial Summary Box
        $y -= 14;
        $s .= sprintf("0.945 0.961 0.985 rg 42 %.2F %.2F 132 re f\n", $y - 122, $w - 84);
        $s .= sprintf("0.075 0.176 0.357 RG 1 w 42 %.2F %.2F 132 re S\n", $y - 122, $w - 84);
        $s .= self::textCmd('F2', 11.5, 56, $y - 14, 'TUITION SETTLEMENT SUMMARY', 0.075, 0.176, 0.357);

        $amountPaid = 'NGN ' . number_format((float)($payment['amount'] ?? 0), 2);
        $invTotal = 'NGN ' . number_format((float)($invoice['total_amount'] ?? 0), 2);
        $invPaid = 'NGN ' . number_format((float)($invoice['paid_amount'] ?? 0), 2);
        $invBal = 'NGN ' . number_format((float)($invoice['balance_due'] ?? 0), 2);

        $finRows = [
            ['This Payment Amount', $amountPaid],
            ['Total Course Tuition', $invTotal],
            ['Cumulative Paid To Date', $invPaid],
            ['Outstanding Balance', $invBal],
        ];
        $fy = $y - 40;
        foreach ($finRows as $i => [$fl, $fv]) {
            $s .= self::textCmd('F1', 10.5, 56, $fy, $fl, 0.25, 0.32, 0.42);
            $s .= self::textCmd('F2', $i === 0 ? 12 : 10.5, 360, $fy, $fv, 0.06, 0.09, 0.16);
            $fy -= 22;
        }

        // Footer verification notice
        $s .= self::centerTextCmd(
            'F1',
            9,
            $w,
            66,
            'Verify student status anytime at https://hambaktech.com.ng/#verify-student/' . (string)($student['student_id'] ?? ''),
            0.35,
            0.42,
            0.52
        );
        $s .= self::centerTextCmd(
            'F1',
            8.5,
            $w,
            50,
            'Generated electronically by HAMBAK Tech Academy LMS. No physical signature required.',
            0.45,
            0.52,
            0.60
        );

        return self::buildSinglePagePdf($w, $h, $s);
    }
}
