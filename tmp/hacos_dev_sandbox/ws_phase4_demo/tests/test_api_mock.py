"""Real localhost HTTP mock server tests for AIE-DEV-INT (7 scenarios)."""
import http.server, json, threading, time, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'mocks'))
from ai_provider_health_adapter import check_provider_health

COUNTERS = {}

class MockHandler(http.server.BaseHTTPRequestHandler):
    def log_message(self, fmt, *args): pass
    def do_GET(self):
        mode = self.path.strip('/').split('/')[0]
        COUNTERS[mode] = COUNTERS.get(mode, 0) + 1
        if mode == 'healthy':
            self.send_response(200); self.send_header('Content-Type','application/json'); self.end_headers()
            self.wfile.write(json.dumps({'status': 'ok'}).encode())
        elif mode == 'auth_err':
            self.send_response(401); self.end_headers()
            self.wfile.write(b'{"error":{"message":"Invalid key sk-proj-SECRET1234567890"}}')
        elif mode == 'no_credits':
            self.send_response(402); self.end_headers()
            self.wfile.write(b'{"error":{"message":"You have no credits remaining. Add credits to continue."}}')
        elif mode == 'rate_retry':
            if COUNTERS[mode] == 1:
                self.send_response(429); self.send_header('Retry-After','0.05'); self.end_headers()
                self.wfile.write(b'{"error":{"message":"Rate limit exceeded"}}')
            else:
                self.send_response(200); self.end_headers(); self.wfile.write(b'{"status":"ok"}')
        elif mode == 'flaky_503':
            if COUNTERS[mode] < 3:
                self.send_response(503); self.end_headers(); self.wfile.write(b'{"error":"overloaded"}')
            else:
                self.send_response(200); self.end_headers(); self.wfile.write(b'{"status":"ok"}')
        elif mode == 'bad_json':
            self.send_response(200); self.end_headers(); self.wfile.write(b'{not valid json')
        elif mode == 'slow_timeout':
            time.sleep(0.8)
            self.send_response(200); self.end_headers(); self.wfile.write(b'{"status":"ok"}')

srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), MockHandler)
port = srv.server_address[1]
t = threading.Thread(target=srv.serve_forever, daemon=True); t.start()
base = f'http://127.0.0.1:{port}'
results = []

try:
    r = check_provider_health(f'{base}/healthy')
    assert r['ok'] and r['status'] == 'ok' and r['attempts'] == 1
    results.append(('200_healthy', 'PASS', r))

    r = check_provider_health(f'{base}/auth_err')
    assert not r['ok'] and r['error_code'] == 'AI_AUTH_ERROR' and 'sk-proj-' not in r['message'] and '[REDACTED]' in r['message']
    results.append(('401_auth_redacted', 'PASS', r))

    r = check_provider_health(f'{base}/no_credits')
    assert not r['ok'] and r['error_code'] == 'AI_INSUFFICIENT_CREDITS' and r['retryable'] is False and r['attempts'] == 1
    results.append(('402_no_credits_no_retry', 'PASS', r))

    r = check_provider_health(f'{base}/rate_retry')
    assert r['ok'] and r['attempts'] == 2
    results.append(('429_retry_after_recovers', 'PASS', r))

    r = check_provider_health(f'{base}/flaky_503')
    assert r['ok'] and r['attempts'] == 3
    results.append(('503_bounded_retry_recovers', 'PASS', r))

    r = check_provider_health(f'{base}/bad_json')
    assert not r['ok'] and r['error_code'] == 'AI_INVALID_RESPONSE'
    results.append(('malformed_json_rejected', 'PASS', r))

    r = check_provider_health(f'{base}/slow_timeout', timeout=0.3)
    assert not r['ok'] and r['error_code'] == 'AI_TIMEOUT'
    results.append(('timeout_handled', 'PASS', r))
finally:
    srv.shutdown()

for name, status, detail in results:
    print(f"  {status}  {name:28s} | http={detail.get('http_status')} attempts={detail.get('attempts')} err={detail.get('error_code')}")
print(f"\nAPI MOCK SUITE: {len(results)}/{len(results)} PASSED")
Path(Path(__file__).resolve().parents[1] / '.artifacts/api_mock_results.json').write_text(
    json.dumps({'passed': len(results), 'total': len(results), 'results': results}, indent=2), encoding='utf-8'
)
