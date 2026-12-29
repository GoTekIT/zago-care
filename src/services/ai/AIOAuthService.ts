/**
 * AIOAuthService.ts
 *
 * 1-Click OAuth PKCE desktop sign-in for AI (OpenRouter PKCE) + Smart API Key auto-detect.
 * Uses RFC 8252 loopback HTTP callback (http://127.0.0.1:<port>/callback) in the user's
 * real system browser (Chrome / Safari / Edge) — zero embedded WebView, zero Cloudflare block,
 * zero manual copy-paste required.
 */

import * as http from 'http';
import * as crypto from 'crypto';
import { shell, clipboard } from 'electron';
import Logger from '../../utils/Logger';
import EventBroadcaster from '../event/EventBroadcaster';
import AIAssistantService from './AIAssistantService';
import AIActivityService from './AIActivityService';

export interface OAuthStartResult {
  success: boolean;
  authUrl?: string;
  port?: number;
  error?: string;
}

export interface SmartKeyDetectResult {
  platform: 'gemini' | 'openai' | 'claude' | 'openrouter' | 'deepseek' | 'grok';
  label: string;
  defaultModel: string;
  models: Array<{ value: string; label: string }>;
}

const PROVIDER_MODELS: Record<SmartKeyDetectResult['platform'], SmartKeyDetectResult> = {
  gemini: {
    platform: 'gemini',
    label: 'Google Gemini',
    defaultModel: 'gemini-2.5-flash',
    models: [
      { value: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash (Nhanh · Miễn phí)' },
      { value: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro (Thông minh)' },
      { value: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash' },
    ],
  },
  openrouter: {
    platform: 'openrouter',
    label: 'OpenRouter (Đa Model AI)',
    defaultModel: 'openrouter/auto',
    models: [
      { value: 'openrouter/auto', label: 'Tự động chọn Model tối ưu (Auto)' },
      { value: 'google/gemini-2.0-flash-exp:free', label: 'Gemini 2.0 Flash (Miễn phí)' },
      { value: 'openai/gpt-4o-mini', label: 'ChatGPT 4o-mini' },
      { value: 'anthropic/claude-3.5-sonnet', label: 'Claude 3.5 Sonnet' },
      { value: 'deepseek/deepseek-chat', label: 'DeepSeek Chat' },
    ],
  },
  openai: {
    platform: 'openai',
    label: 'OpenAI ChatGPT',
    defaultModel: 'gpt-4o-mini',
    models: [
      { value: 'gpt-4o-mini', label: 'GPT-4o Mini (Nhanh · Tiết kiệm)' },
      { value: 'gpt-4o', label: 'GPT-4o (Mạnh mẽ)' },
    ],
  },
  claude: {
    platform: 'claude',
    label: 'Anthropic Claude',
    defaultModel: 'claude-sonnet-4-20250514',
    models: [
      { value: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4 (Khuyên dùng)' },
      { value: 'claude-haiku-4-5-20251001', label: 'Claude Haiku 4.5 (Nhanh)' },
    ],
  },
  deepseek: {
    platform: 'deepseek',
    label: 'DeepSeek AI',
    defaultModel: 'deepseek-chat',
    models: [
      { value: 'deepseek-chat', label: 'DeepSeek Chat (Tiết kiệm)' },
      { value: 'deepseek-reasoner', label: 'DeepSeek Reasoner' },
    ],
  },
  grok: {
    platform: 'grok',
    label: 'xAI Grok',
    defaultModel: 'grok-4.6',
    models: [
      { value: 'grok-4.6', label: 'Grok 4.6' },
      { value: 'grok-4.5', label: 'Grok 4.5' },
    ],
  },
};

export function detectProviderFromApiKey(rawKey: string, fallbackPlatform?: string): SmartKeyDetectResult {
  const key = String(rawKey || '').trim();
  if (key.startsWith('AIza')) return PROVIDER_MODELS.gemini;
  if (key.startsWith('sk-or-')) return PROVIDER_MODELS.openrouter;
  if (key.startsWith('sk-ant-')) return PROVIDER_MODELS.claude;
  if (key.startsWith('xai-')) return PROVIDER_MODELS.grok;
  if (key.startsWith('sk-proj-')) return PROVIDER_MODELS.openai;
  if (key.startsWith('sk-')) {
    if (fallbackPlatform === 'deepseek') return PROVIDER_MODELS.deepseek;
    return PROVIDER_MODELS.openai;
  }
  const fb = (fallbackPlatform || 'gemini') as SmartKeyDetectResult['platform'];
  return PROVIDER_MODELS[fb] || PROVIDER_MODELS.gemini;
}

function base64UrlEncode(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function renderCallbackHtml(success: boolean, title: string, subtitle: string): string {
  const color = success ? '#10b981' : '#ef4444';
  const badge = success ? '✓' : '!';
  return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title} — Zago Care</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #0f172a; color: #f8fafc;
      min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px;
    }
    .card {
      max-width: 440px; width: 100%; background: #1e293b; border: 1px solid #334155;
      border-radius: 18px; padding: 32px 28px; text-align: center;
      box-shadow: 0 20px 50px rgba(0,0,0,0.45);
    }
    .icon {
      width: 56px; height: 56px; border-radius: 999px; margin: 0 auto 18px;
      display: flex; align-items: center; justify-content: center;
      background: ${color}22; color: ${color}; border: 2px solid ${color};
      font-size: 26px; font-weight: 700;
    }
    h1 { font-size: 20px; font-weight: 700; margin-bottom: 10px; }
    p { font-size: 14px; color: #94a3b8; line-height: 1.6; }
    .brand { margin-top: 22px; font-size: 12px; color: #64748b; }
  </style>
</head>
<body>
  <div class="card">
    <div class="icon">${badge}</div>
    <h1>${title}</h1>
    <p>${subtitle}</p>
    <div class="brand">Zago Care AI · GoTek</div>
  </div>
  <script>setTimeout(() => { try { window.close(); } catch {} }, 4500);</script>
</body>
</html>`;
}

class AIOAuthService {
  private static instance: AIOAuthService;
  private activeServer: http.Server | null = null;
  private activeTimeout: ReturnType<typeof setTimeout> | null = null;
  private pendingVerifier: string | null = null;
  private status: 'idle' | 'waiting' | 'exchanging' | 'connected' | 'error' = 'idle';
  private lastError = '';

  public static getInstance(): AIOAuthService {
    if (!AIOAuthService.instance) {
      AIOAuthService.instance = new AIOAuthService();
    }
    return AIOAuthService.instance;
  }

  public getStatus(): { status: string; error?: string } {
    return { status: this.status, error: this.lastError || undefined };
  }

  public cancelPending(): void {
    if (this.activeTimeout) {
      clearTimeout(this.activeTimeout);
      this.activeTimeout = null;
    }
    if (this.activeServer) {
      try { this.activeServer.close(); } catch {}
      this.activeServer = null;
    }
    this.pendingVerifier = null;
    if (this.status === 'waiting') {
      this.status = 'idle';
    }
  }

  /**
   * 1-Click OpenRouter OAuth PKCE sign-in via the user's real browser.
   * Zero embedded WebView, zero Cloudflare/Google block, zero manual copy-paste.
   */
  public async startOpenRouterOAuth(): Promise<OAuthStartResult> {
    this.cancelPending();
    this.status = 'waiting';
    this.lastError = '';

    const codeVerifier = base64UrlEncode(crypto.randomBytes(32));
    const codeChallenge = base64UrlEncode(crypto.createHash('sha256').update(codeVerifier).digest());
    this.pendingVerifier = codeVerifier;

    return await new Promise<OAuthStartResult>((resolve) => {
      const server = http.createServer(async (req, res) => {
        try {
          const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
          if (reqUrl.pathname !== '/callback') {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Not found');
            return;
          }
          const code = reqUrl.searchParams.get('code') || '';
          if (!code) {
            this.status = 'error';
            this.lastError = 'Không nhận được mã xác thực từ trình duyệt.';
            res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(renderCallbackHtml(false, 'Đăng nhập chưa hoàn tất', 'Không nhận được mã xác thực. Vui lòng thử lại trong Zago Care.'));
            EventBroadcaster.emit('ai:oauthUpdated', { status: 'error', error: this.lastError });
            this.cancelPending();
            return;
          }

          this.status = 'exchanging';
          EventBroadcaster.emit('ai:oauthUpdated', { status: 'exchanging' });

          const exchangeRes = await fetch('https://openrouter.ai/api/v1/auth/keys', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              code,
              code_verifier: this.pendingVerifier,
              code_challenge_method: 'S256',
            }),
            signal: AbortSignal.timeout(20_000),
          });
          const data: any = await exchangeRes.json().catch(() => ({}));
          if (!exchangeRes.ok || !data?.key) {
            const errMsg = data?.error?.message || data?.message || `HTTP ${exchangeRes.status}`;
            this.status = 'error';
            this.lastError = `Không thể tạo kết nối AI: ${errMsg}`;
            res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(renderCallbackHtml(false, 'Kết nối thất bại', this.lastError));
            EventBroadcaster.emit('ai:oauthUpdated', { status: 'error', error: this.lastError });
            this.cancelPending();
            return;
          }

          const apiKey = String(data.key).trim();
          const aiSvc = AIAssistantService.getInstance();
          const existing = aiSvc.listAssistants().find((a) => a.platform === 'openrouter');
          const savedId = aiSvc.saveAssistant({
            ...(existing || {}),
            id: existing?.id,
            name: 'Zago AI (Đăng nhập nhanh)',
            platform: 'openrouter',
            model: existing?.model || 'openrouter/auto',
            apiKey,
            enabled: true,
            isDefault: true,
            maxTokens: existing?.maxTokens || 2048,
            temperature: existing?.temperature ?? 0.7,
          });
          aiSvc.autoConfigureSystemAI();

          AIActivityService.getInstance().record({
            kind: 'system',
            status: 'success',
            title: 'Đăng nhập nhanh AI thành công (OpenRouter OAuth)',
            detail: 'Đã tự động kích hoạt làm Trợ lý AI mặc định cho toàn hệ thống.',
            platform: 'openrouter',
            model: existing?.model || 'openrouter/auto',
            channel: 'system',
          });

          this.status = 'connected';
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(
            renderCallbackHtml(
              true,
              'Đăng nhập AI thành công!',
              'Zago Care đã tự động kết nối tài khoản AI của bạn. Bạn có thể đóng tab này và quay lại ứng dụng.',
            ),
          );
          EventBroadcaster.emit('ai:oauthUpdated', {
            status: 'connected',
            assistantId: savedId,
            platform: 'openrouter',
            model: existing?.model || 'openrouter/auto',
          });
          this.cancelPending();
        } catch (err: any) {
          this.status = 'error';
          this.lastError = err?.message || 'Lỗi không xác định khi xác thực AI.';
          try {
            res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(renderCallbackHtml(false, 'Có lỗi xảy ra', this.lastError));
          } catch {}
          EventBroadcaster.emit('ai:oauthUpdated', { status: 'error', error: this.lastError });
          this.cancelPending();
        }
      });

      server.on('error', (err: any) => {
        Logger.error(`[AIOAuthService] loopback server error: ${err?.message || err}`);
        this.status = 'error';
        this.lastError = err?.message || 'Không mở được cổng xác thực nội bộ.';
        resolve({ success: false, error: this.lastError });
      });

      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        const port = typeof addr === 'object' && addr ? addr.port : 0;
        if (!port) {
          this.cancelPending();
          resolve({ success: false, error: 'Không cấp phát được cổng callback.' });
          return;
        }
        this.activeServer = server;
        const callbackUrl = `http://127.0.0.1:${port}/callback`;
        const authUrl = `https://openrouter.ai/auth?callback_url=${encodeURIComponent(callbackUrl)}&code_challenge=${encodeURIComponent(codeChallenge)}&code_challenge_method=S256`;

        // Auto-close loopback server after 5 minutes if user abandons browser tab
        this.activeTimeout = setTimeout(() => {
          Logger.log('[AIOAuthService] OAuth session timed out after 5m, closing loopback server');
          this.cancelPending();
          EventBroadcaster.emit('ai:oauthUpdated', { status: 'idle' });
        }, 5 * 60 * 1000);
        (this.activeTimeout as any).unref?.();

        Logger.log(`[AIOAuthService] Starting 1-Click OAuth PKCE on ${callbackUrl}`);
        void shell.openExternal(authUrl);
        EventBroadcaster.emit('ai:oauthUpdated', { status: 'waiting', authUrl });
        resolve({ success: true, authUrl, port });
      });
    });
  }

  /**
   * Smart 1-step API key connect: reads key (or clipboard), auto-detects provider & best model,
   * saves assistant, runs a live test ping, and auto-configures system failover.
   */
  public async smartConnectKey(params: {
    apiKey?: string;
    fromClipboard?: boolean;
    platform?: string;
    model?: string;
    baseUrl?: string;
  }): Promise<{
    success: boolean;
    assistantId?: string;
    platform?: string;
    model?: string;
    label?: string;
    latencyMs?: number;
    testMessage?: string;
    error?: string;
  }> {
    const rawKey = (params.fromClipboard ? clipboard.readText() : params.apiKey || '').trim();
    if (!rawKey) {
      return {
        success: false,
        error: params.fromClipboard
          ? 'Clipboard đang trống. Hãy sao chép mã API rồi bấm lại.'
          : 'Vui lòng dán mã API Key.',
      };
    }

    const detected = detectProviderFromApiKey(rawKey, params.platform);
    const chosenPlatform = (params.platform && params.platform !== 'auto' ? params.platform : detected.platform) as SmartKeyDetectResult['platform'];
    const chosenMeta = PROVIDER_MODELS[chosenPlatform] || detected;
    const chosenModel = (params.model || '').trim() || chosenMeta.defaultModel;

    const aiSvc = AIAssistantService.getInstance();
    const existing = aiSvc.listAssistants().find((a) => a.platform === chosenPlatform);

    const savedId = aiSvc.saveAssistant({
      ...(existing || {}),
      id: existing?.id,
      name: `${chosenMeta.label}`,
      platform: chosenPlatform as any,
      model: chosenModel,
      apiKey: rawKey,
      baseUrl: params.baseUrl?.trim() || undefined,
      enabled: true,
      isDefault: true,
      maxTokens: existing?.maxTokens || 2048,
      temperature: existing?.temperature ?? 0.7,
    });

    // Live connection test
    const start = Date.now();
    const testRes = await aiSvc.testConnection(savedId, { feature: 'test' });
    const latencyMs = Date.now() - start;

    if (!testRes.success) {
      // Remove newly created invalid assistant so user doesn't get stuck with a broken default
      if (!existing) {
        try { aiSvc.deleteAssistant(savedId); } catch {}
      }
      return {
        success: false,
        platform: chosenPlatform,
        model: chosenModel,
        label: chosenMeta.label,
        latencyMs,
        error: testRes.message || 'Mã API không hợp lệ hoặc không thể kết nối.',
      };
    }

    aiSvc.autoConfigureSystemAI();
    AIActivityService.getInstance().record({
      kind: 'system',
      status: 'success',
      title: `Kết nối ${chosenMeta.label} (${chosenModel}) thành công`,
      detail: `Phản hồi trong ${latencyMs}ms · Đã kích hoạt toàn hệ thống.`,
      platform: chosenPlatform,
      model: chosenModel,
      latencyMs,
      channel: 'system',
    });

    return {
      success: true,
      assistantId: savedId,
      platform: chosenPlatform,
      model: chosenModel,
      label: chosenMeta.label,
      latencyMs,
      testMessage: testRes.message,
    };
  }
}

export default AIOAuthService;
