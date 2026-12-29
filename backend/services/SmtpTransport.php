<?php
declare(strict_types=1);

namespace Hambak\Services;

use RuntimeException;
use InvalidArgumentException;

/**
 * RFC 5321 / RFC 2822 Native SMTP Socket Transport
 * Pure PHP implementation supporting SSL, TLS/STARTTLS, AUTH LOGIN/PLAIN.
 */
class SmtpTransport
{
    private string $host;
    private int $port;
    private string $encryption; // 'ssl', 'tls', 'none'
    private string $username;
    private string $password;
    private int $timeout;
    private array $transcript = [];

    public function __construct(
        string $host,
        int $port = 465,
        string $encryption = 'ssl',
        string $username = '',
        string $password = '',
        int $timeout = 15
    ) {
        $this->host = trim($host);
        $this->port = $port > 0 ? $port : 465;
        $this->encryption = strtolower(trim($encryption));
        $this->username = trim($username);
        $this->password = $password;
        $this->timeout = max(5, $timeout);
    }

    /**
     * Send email message via SMTP.
     *
     * @param string $fromEmail
     * @param string $fromName
     * @param string $toEmail
     * @param string $subject
     * @param string $htmlBody
     * @param string $textBody
     * @param string|null $replyTo
     * @param string|null $envelopeFrom
     * @param array<int, array{filename: string, content: string, mime?: string}> $attachments
     * @return array{success: bool, messageId: string, transcript: array, error?: string}
     */
    public function send(
        string $fromEmail,
        string $fromName,
        string $toEmail,
        string $subject,
        string $htmlBody,
        string $textBody = '',
        ?string $replyTo = null,
        ?string $envelopeFrom = null,
        array $attachments = []
    ): array {
        $this->transcript = [];
        $socket = null;

        try {
            if (empty($this->host)) {
                throw new InvalidArgumentException('SMTP host is not configured');
            }
            if (!filter_var($toEmail, FILTER_VALIDATE_EMAIL)) {
                throw new InvalidArgumentException("Invalid recipient email: {$toEmail}");
            }
            if (!filter_var($fromEmail, FILTER_VALIDATE_EMAIL)) {
                $fromEmail = 'no-reply@hambaktech.com.ng';
            }

            // 1. Establish Socket Connection
            $target = $this->host;
            if ($this->encryption === 'ssl') {
                $target = 'ssl://' . $this->host;
            } elseif ($this->encryption === 'tls' || $this->encryption === 'none') {
                $target = 'tcp://' . $this->host;
            }

            $sslOptions = [
                'verify_peer' => true,
                'verify_peer_name' => true,
                'allow_self_signed' => false,
                'peer_name' => $this->host,
            ];

            $context = stream_context_create([
                'ssl' => $sslOptions,
            ]);

            $errno = 0;
            $errstr = '';
            $this->log("CONNECT {$target}:{$this->port} (timeout: {$this->timeout}s)");

            $socket = @stream_socket_client(
                "{$target}:{$this->port}",
                $errno,
                $errstr,
                (float)$this->timeout,
                STREAM_CLIENT_CONNECT,
                $context
            );

            if (!$socket) {
                throw new RuntimeException("SMTP connection to {$this->host}:{$this->port} failed: {$errstr} ({$errno})");
            }

            stream_set_timeout($socket, $this->timeout);

            // 2. Read Initial Greeting (220)
            $greeting = $this->readResponse($socket);
            if ($greeting['code'] !== 220) {
                throw new RuntimeException("SMTP server rejected connection: {$greeting['text']}");
            }

            // 3. Send EHLO / HELO
            $clientHost = !empty($_SERVER['SERVER_NAME']) ? $_SERVER['SERVER_NAME'] : 'hambaktech.com.ng';
            $ehlo = $this->sendCommand($socket, "EHLO {$clientHost}");
            if ($ehlo['code'] !== 250) {
                // Fallback to HELO
                $helo = $this->sendCommand($socket, "HELO {$clientHost}");
                if ($helo['code'] !== 250) {
                    throw new RuntimeException("SMTP handshake failed: {$helo['text']}");
                }
            }

            // 4. STARTTLS upgrade if requested
            if ($this->encryption === 'tls') {
                $tlsResp = $this->sendCommand($socket, 'STARTTLS');
                if ($tlsResp['code'] !== 220) {
                    throw new RuntimeException("SMTP STARTTLS failed: {$tlsResp['text']}");
                }

                foreach ($sslOptions as $optKey => $optVal) {
                    stream_context_set_option($socket, 'ssl', $optKey, $optVal);
                }

                $cryptoMethod = STREAM_CRYPTO_METHOD_TLS_CLIENT;
                if (defined('STREAM_CRYPTO_METHOD_TLSv1_2_CLIENT')) {
                    $cryptoMethod |= STREAM_CRYPTO_METHOD_TLSv1_2_CLIENT;
                }
                if (defined('STREAM_CRYPTO_METHOD_TLSv1_3_CLIENT')) {
                    $cryptoMethod |= STREAM_CRYPTO_METHOD_TLSv1_3_CLIENT;
                }

                $cryptoOk = stream_socket_enable_crypto($socket, true, $cryptoMethod);
                if (!$cryptoOk) {
                    throw new RuntimeException('SMTP TLS certificate verification or encryption handshake failed');
                }

                // Re-send EHLO after TLS upgrade
                $ehloAfterTls = $this->sendCommand($socket, "EHLO {$clientHost}");
                if ($ehloAfterTls['code'] !== 250) {
                    throw new RuntimeException("SMTP EHLO after TLS failed: {$ehloAfterTls['text']}");
                }
            }

            // 5. Authentication
            if (!empty($this->username) && !empty($this->password)) {
                $authResp = $this->sendCommand($socket, 'AUTH LOGIN');
                if ($authResp['code'] === 334) {
                    // Send username
                    $userResp = $this->sendCommand($socket, base64_encode($this->username), true);
                    if ($userResp['code'] !== 334) {
                        throw new RuntimeException("SMTP username rejected: {$userResp['text']}");
                    }
                    // Send password
                    $passResp = $this->sendCommand($socket, base64_encode($this->password), true);
                    if ($passResp['code'] !== 235) {
                        throw new RuntimeException("SMTP authentication failed: {$passResp['text']}");
                    }
                } elseif ($authResp['code'] === 503 || $authResp['code'] === 502) {
                    // Try AUTH PLAIN
                    $plainPayload = base64_encode("\0{$this->username}\0{$this->password}");
                    $plainResp = $this->sendCommand($socket, "AUTH PLAIN {$plainPayload}", true);
                    if ($plainResp['code'] !== 235) {
                        throw new RuntimeException("SMTP AUTH PLAIN failed: {$plainResp['text']}");
                    }
                } else {
                    throw new RuntimeException("SMTP server refused authentication: {$authResp['text']}");
                }
            }

            // 6. MAIL FROM (with authenticated-user envelope fallback if server restricts MAIL FROM)
            $envelopeSender = (!empty($envelopeFrom) && filter_var($envelopeFrom, FILTER_VALIDATE_EMAIL))
                ? $envelopeFrom
                : $fromEmail;
            $mailFromResp = $this->sendCommand($socket, "MAIL FROM:<{$envelopeSender}>");
            if ($mailFromResp['code'] !== 250) {
                if (
                    !empty($this->username)
                    && filter_var($this->username, FILTER_VALIDATE_EMAIL)
                    && strtolower($this->username) !== strtolower($envelopeSender)
                ) {
                    $this->sendCommand($socket, 'RSET');
                    $fallbackResp = $this->sendCommand($socket, "MAIL FROM:<{$this->username}>");
                    if ($fallbackResp['code'] !== 250) {
                        throw new RuntimeException("SMTP MAIL FROM failed: {$fallbackResp['text']}");
                    }
                } else {
                    throw new RuntimeException("SMTP MAIL FROM failed: {$mailFromResp['text']}");
                }
            }

            // 7. RCPT TO
            $rcptResp = $this->sendCommand($socket, "RCPT TO:<{$toEmail}>");
            if ($rcptResp['code'] !== 250 && $rcptResp['code'] !== 251) {
                throw new RuntimeException("SMTP RCPT TO rejected recipient {$toEmail}: {$rcptResp['text']}");
            }

            // 8. DATA
            $dataResp = $this->sendCommand($socket, 'DATA');
            if ($dataResp['code'] !== 354) {
                throw new RuntimeException("SMTP DATA command rejected: {$dataResp['text']}");
            }

            // 9. Build MIME Message
            $fromDomain = str_contains($fromEmail, '@')
                ? substr(strrchr($fromEmail, '@'), 1)
                : $this->host;
            $messageId = sprintf('<%s.%s@%s>', bin2hex(random_bytes(12)), (string)time(), $fromDomain);
            $mimeData = $this->buildMimeMessage(
                $fromEmail,
                $fromName,
                $toEmail,
                $subject,
                $htmlBody,
                $textBody,
                $messageId,
                $replyTo,
                $attachments
            );

            // Send payload with dot termination
            $this->log('SEND [MIME payload + dot]');
            fwrite($socket, $mimeData . "\r\n.\r\n");

            $finalResp = $this->readResponse($socket);
            if ($finalResp['code'] !== 250) {
                throw new RuntimeException("SMTP message dispatch failed: {$finalResp['text']}");
            }

            // 10. QUIT
            $this->sendCommand($socket, 'QUIT');
            fclose($socket);

            return [
                'success' => true,
                'messageId' => $messageId,
                'transcript' => $this->transcript,
            ];
        } catch (\Throwable $e) {
            if ($socket) {
                @fclose($socket);
            }
            return [
                'success' => false,
                'messageId' => '',
                'transcript' => $this->transcript,
                'error' => $e->getMessage(),
            ];
        }
    }

    /**
     * Send command and return parsed response.
     */
    private function sendCommand($socket, string $command, bool $maskLog = false): array
    {
        $logCommand = $maskLog ? '*** [CREDENTIAL MASKED] ***' : $command;
        $this->log("> {$logCommand}");

        fwrite($socket, $command . "\r\n");
        return $this->readResponse($socket);
    }

    /**
     * Read multiline response from SMTP socket.
     */
    private function readResponse($socket): array
    {
        $response = '';
        $code = 0;

        while (!feof($socket)) {
            $line = fgets($socket, 1024);
            if ($line === false) {
                break;
            }
            $response .= $line;

            // Check if line is terminal: 3-digit code followed by space (or end)
            if (preg_match('/^([0-9]{3})[ ](.*)$/', $line, $matches)) {
                $code = (int)$matches[1];
                break;
            }
            // In case of multiline (code followed by hyphen): e.g. "250-SIZE 52428800"
            if (preg_match('/^([0-9]{3})-(.*)$/', $line, $matches)) {
                $code = (int)$matches[1];
            }
        }

        $trimmed = trim($response);
        $this->log("< {$trimmed}");

        return [
            'code' => $code,
            'text' => $trimmed,
        ];
    }

    /**
     * Build RFC 2822 MIME multipart/alternative payload.
     */
    private function buildMimeMessage(
        string $fromEmail,
        string $fromName,
        string $toEmail,
        string $subject,
        string $htmlBody,
        string $textBody,
        string $messageId,
        ?string $replyTo = null,
        array $attachments = []
    ): string {
        $seed = uniqid((string)microtime(true), true);
        $altBoundary = '=_hambak_alt_' . md5($seed);
        $mixedBoundary = '=_hambak_mix_' . md5($seed . '_mix');
        $date = date('r');
        $cleanSubject = str_replace(["\r", "\n"], '', $subject);
        if (preg_match('/^[\x20-\x7E]+$/', $cleanSubject)) {
            $encodedSubject = $cleanSubject;
        } elseif (function_exists('mb_encode_mimeheader')) {
            $encodedSubject = mb_encode_mimeheader($cleanSubject, 'UTF-8', 'B', "\r\n");
        } else {
            $encodedSubject = '=?UTF-8?B?' . base64_encode($cleanSubject) . '?=';
        }

        $cleanFromName = trim(str_replace(["\r", "\n", '"'], ['', '', "'"], $fromName));
        if ($cleanFromName === '') {
            $fromHeader = "<{$fromEmail}>";
        } elseif (preg_match('/^[\x20-\x7E]+$/', $cleanFromName)) {
            $fromHeader = "\"{$cleanFromName}\" <{$fromEmail}>";
        } else {
            $fromHeader = '=?UTF-8?B?' . base64_encode($cleanFromName) . '?= ' . "<{$fromEmail}>";
        }

        if (empty($textBody)) {
            $textBody = strip_tags(preg_replace('/<br\s*\/?>/i', "\n", $htmlBody));
        }

        $validAttachments = [];
        foreach ($attachments as $att) {
            if (!is_array($att) || !isset($att['content']) || !is_string($att['content'])) {
                continue;
            }
            $rawName = basename((string)($att['filename'] ?? 'attachment.bin'));
            $safeName = preg_replace('/[^A-Za-z0-9._-]/', '_', $rawName) ?: 'attachment.bin';
            $rawMime = trim(str_replace(["\r", "\n", ';', '"'], '', (string)($att['mime'] ?? 'application/octet-stream')));
            if ($rawMime === '' || !preg_match('/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i', $rawMime)) {
                $rawMime = 'application/octet-stream';
            }
            $validAttachments[] = [
                'filename' => $safeName,
                'mime' => $rawMime,
                'content' => $att['content'],
            ];
        }

        $headers = [];
        $headers[] = "Date: {$date}";
        $headers[] = "From: {$fromHeader}";
        $headers[] = "To: <{$toEmail}>";
        if (!empty($replyTo) && filter_var($replyTo, FILTER_VALIDATE_EMAIL)) {
            $headers[] = "Reply-To: <{$replyTo}>";
        }
        $headers[] = "Subject: {$encodedSubject}";
        $headers[] = "Message-ID: {$messageId}";
        $headers[] = "X-Mailer: HambakTech-MailEngine/1.0";
        $headers[] = "MIME-Version: 1.0";

        $textEncoded = rtrim(quoted_printable_encode($textBody), "\r\n");
        $htmlEncoded = rtrim(quoted_printable_encode($htmlBody), "\r\n");

        $body = [];
        if (count($validAttachments) > 0) {
            $headers[] = "Content-Type: multipart/mixed; boundary=\"{$mixedBoundary}\"";
            $body[] = "--{$mixedBoundary}";
            $body[] = "Content-Type: multipart/alternative; boundary=\"{$altBoundary}\"";
            $body[] = '';
        } else {
            $headers[] = "Content-Type: multipart/alternative; boundary=\"{$altBoundary}\"";
        }

        $body[] = "--{$altBoundary}";
        $body[] = 'Content-Type: text/plain; charset=UTF-8';
        $body[] = 'Content-Transfer-Encoding: quoted-printable';
        $body[] = '';
        $body[] = $textEncoded;
        $body[] = '';

        $body[] = "--{$altBoundary}";
        $body[] = 'Content-Type: text/html; charset=UTF-8';
        $body[] = 'Content-Transfer-Encoding: quoted-printable';
        $body[] = '';
        $body[] = $htmlEncoded;
        $body[] = '';

        $body[] = "--{$altBoundary}--";

        if (count($validAttachments) > 0) {
            foreach ($validAttachments as $att) {
                $body[] = '';
                $body[] = "--{$mixedBoundary}";
                $body[] = "Content-Type: {$att['mime']}; name=\"{$att['filename']}\"";
                $body[] = 'Content-Transfer-Encoding: base64';
                $body[] = "Content-Disposition: attachment; filename=\"{$att['filename']}\"";
                $body[] = '';
                $body[] = rtrim(chunk_split(base64_encode($att['content']), 76, "\r\n"), "\r\n");
            }
            $body[] = '';
            $body[] = "--{$mixedBoundary}--";
        }

        // Dot stuffing: ensure lines starting with a dot are prefixed with another dot per RFC 5321
        $fullPayload = implode("\r\n", $headers) . "\r\n\r\n" . implode("\r\n", $body);
        return preg_replace('/^\./m', '..', $fullPayload);
    }

    private function log(string $msg): void
    {
        $this->transcript[] = [
            'time' => microtime(true),
            'entry' => $msg,
        ];
    }

    public function getTranscript(): array
    {
        return $this->transcript;
    }
}
