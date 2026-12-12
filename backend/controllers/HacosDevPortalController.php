<?php

declare(strict_types=1);

namespace HambakTech\Controllers;

use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Services\Hacos\HacosDevPortalService;
use HambakTech\Services\Hacos\HacosFoundationService;

/**
 * HACOS Phase R — Customer Developer Portal Controller.
 * OpenAPI 3.1 document is public read-only; portal self-service routes require authenticated customer JWT.
 */
final class HacosDevPortalController
{
    private Database $db;

    public function __construct()
    {
        $this->db = Database::getInstance();
    }

    public function openApiSpec(Request $request): void
    {
        Response::json(HacosDevPortalService::buildOpenApiSpec($this->db), 200);
    }

    public function overview(Request $request): void
    {
        $user = Auth::requireAuth($request);
        Response::json(HacosDevPortalService::getOverview($this->db, (string)$user['id']), 200);
    }

    public function saveProfile(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $res = HacosDevPortalService::saveProfile($this->db, (string)$user['id'], $request->getBody());
        if ($res['status'] < 400) {
            HacosFoundationService::appendAuditEvent(
                $this->db,
                $user,
                'HACOS_DEV_PORTAL_PROFILE_SAVED',
                'developer_portal_profile',
                (string)$user['id'],
                ['onboarding_step' => $res['data']['profile']['onboarding_step'] ?? null],
                'success',
                $request
            );
        }
        $this->emit($res);
    }

    public function createApp(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $res = HacosDevPortalService::createSelfServiceSandboxApp($this->db, (string)$user['id'], $request->getBody());
        if ($res['status'] < 400) {
            $app = $res['data']['app'] ?? [];
            HacosFoundationService::appendAuditEvent(
                $this->db,
                $user,
                'HACOS_DEV_PORTAL_APP_CREATED',
                'public_api_app',
                isset($app['id']) ? (string)$app['id'] : null,
                ['environment' => $app['environment'] ?? 'sandbox', 'status' => $app['status'] ?? null],
                'success',
                $request
            );
        }
        $this->emit($res);
    }

    public function issueOrRotateKey(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $res = HacosDevPortalService::issueOrRotateSelfServiceKey($this->db, (string)$user['id'], $request->getBody());
        if ($res['status'] < 400) {
            $key = $res['data']['api_key'] ?? [];
            HacosFoundationService::appendAuditEvent(
                $this->db,
                $user,
                !empty($key['rotated_from_key_id']) ? 'HACOS_DEV_PORTAL_KEY_ROTATED' : 'HACOS_DEV_PORTAL_KEY_ISSUED',
                'customer_api_key',
                isset($key['id']) ? (string)$key['id'] : null,
                ['environment' => $key['environment'] ?? 'sandbox', 'app_id' => $key['app_id'] ?? null],
                'success',
                $request
            );
        }
        $this->emit($res);
    }

    public function revokeKey(Request $request, array $params = []): void
    {
        $user = Auth::requireAuth($request);
        $keyId = trim((string)($params['id'] ?? $request->param('id', '')));
        $res = HacosDevPortalService::revokeSelfServiceKey($this->db, (string)$user['id'], $keyId);
        if ($res['status'] < 400) {
            HacosFoundationService::appendAuditEvent(
                $this->db,
                $user,
                'HACOS_DEV_PORTAL_KEY_REVOKED',
                'customer_api_key',
                $keyId,
                ['status' => 'revoked'],
                'success',
                $request
            );
        }
        $this->emit($res);
    }

    public function submitFeedback(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $res = HacosDevPortalService::submitFeedback($this->db, (string)$user['id'], $request->getBody());
        $this->emit($res);
    }

    /** @param array<string, mixed> $res */
    private function emit(array $res): void
    {
        $status = (int)($res['status'] ?? 500);
        if ($status >= 400) {
            $err = (string)($res['error'] ?? 'Request failed.');
            Response::json([
                'success' => false,
                'code' => $res['code'] ?? null,
                'error' => $err,
                'message' => $err,
            ], $status);
        }
        Response::json(['success' => true] + ($res['data'] ?? []), $status);
    }
}
