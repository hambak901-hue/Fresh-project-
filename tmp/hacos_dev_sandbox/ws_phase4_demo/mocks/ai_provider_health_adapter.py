"""Isolated API Integration Adapter (zero live creds, zero customer transactions)."""
import json, re, time, urllib.request, urllib.error

def redact(text):
    return re.sub(r'\b(sk-[A-Za-z0-9_-]{8,}|Bearer\s+\S+)\b', '[REDACTED]', str(text or ''), flags=re.I)

def check_provider_health(base_url, api_key='sk-mock-000000000000', timeout=0.5, max_retries=2):
    url = f"{base_url.rstrip('/')}/health"
    headers = {'Authorization': f'Bearer {api_key}', 'Accept': 'application/json'}
    attempts = 0
    last_err = None
    while attempts <= max_retries:
        attempts += 1
        req = urllib.request.Request(url, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                raw = resp.read().decode('utf-8', 'replace')
                try:
                    data = json.loads(raw)
                except ValueError:
                    return {'ok': False, 'error_code': 'AI_INVALID_RESPONSE', 'http_status': resp.status, 'attempts': attempts, 'message': 'Malformed JSON response.'}
                if not isinstance(data, dict) or 'status' not in data:
                    return {'ok': False, 'error_code': 'AI_SCHEMA_ERROR', 'http_status': resp.status, 'attempts': attempts, 'message': 'Missing status field.'}
                return {'ok': True, 'status': data['status'], 'http_status': resp.status, 'attempts': attempts, 'error_code': None}
        except urllib.error.HTTPError as e:
            body = e.read().decode('utf-8', 'replace')
            msg = redact(body[:200])
            if e.code == 402 or 'no credits remaining' in body.lower():
                return {'ok': False, 'error_code': 'AI_INSUFFICIENT_CREDITS', 'http_status': e.code, 'attempts': attempts, 'retryable': False, 'message': msg}
            if e.code in (401, 403):
                return {'ok': False, 'error_code': 'AI_AUTH_ERROR', 'http_status': e.code, 'attempts': attempts, 'retryable': False, 'message': msg}
            if e.code == 429:
                last_err = {'ok': False, 'error_code': 'AI_RATE_LIMITED', 'http_status': 429, 'attempts': attempts, 'retryable': True, 'message': msg}
                if attempts <= max_retries:
                    ra = float(e.headers.get('Retry-After', '0.05'))
                    time.sleep(min(0.2, max(0.02, ra)))
                    continue
                return last_err
            if e.code in (500, 502, 503, 504):
                last_err = {'ok': False, 'error_code': 'AI_PROVIDER_ERROR', 'http_status': e.code, 'attempts': attempts, 'retryable': True, 'message': msg}
                if attempts <= max_retries:
                    time.sleep(0.05 * attempts)
                    continue
                return last_err
            return {'ok': False, 'error_code': 'AI_HTTP_ERROR', 'http_status': e.code, 'attempts': attempts, 'retryable': False, 'message': msg}
        except Exception as e:
            if 'timed out' in str(e).lower():
                return {'ok': False, 'error_code': 'AI_TIMEOUT', 'http_status': 0, 'attempts': attempts, 'retryable': True, 'message': 'Upstream timeout.'}
            return {'ok': False, 'error_code': 'AI_NETWORK_ERROR', 'http_status': 0, 'attempts': attempts, 'retryable': True, 'message': redact(str(e))}
    return last_err or {'ok': False, 'error_code': 'AI_UNKNOWN', 'attempts': attempts}
