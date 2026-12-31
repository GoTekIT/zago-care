/**
 * AIAssistantService.ts
 *
 * Main-process singleton service for AI Assistants.
 * Manages CRUD, API calls to LLM providers, chat suggestions, and direct chat.
 * Reuses the same OpenAI/Gemini/Deepseek/Grok patterns from WorkflowEngineService.
 */

import { safeStorage } from 'electron';
import { v4 as uuidv4 } from 'uuid';
import DatabaseService from '../database/DatabaseService';
import EventBroadcaster from '../event/EventBroadcaster';
import IntegrationRegistry from '../integrations/IntegrationRegistry';
import Logger from '../../utils/Logger';
import { requestAICompletion } from './AIProviderAdapter';
import AIActivityService from './AIActivityService';
import AICliService, { cliProviderFromPlatform } from './AICliService';
import AIWebLoginService, { providerFromPlatform } from './AIWebLoginService';
import { AI_LOOP, AI_SHARED_USE_DISABLED, getPluginAiBridge } from './pluginAiBridge';
import { normalizeAIModel } from '../../shared/ai/aiModelCatalog';
import {
  FALLBACK_ERROR_CODES, PLUGIN_AI_PLATFORM, isPluginAiErrorCode, parsePluginAiRef, type AiRequestOrigin,
} from '../../shared/ai/pluginAiProvider';
import { normalizeSuggestionCount, parseSuggestionResult, suggestionSystemPrompt } from '../../shared/ai/replySuggestions';
import type { AIAssistant, AIAssistantFile, ChatMessage, AIPlatform } from '../../models';
import { tr } from '../../shared/i18n';
import KnowledgeRagService from './KnowledgeRagService';

// ─── Encryption helpers ───────────────────────────────────────────────────────

function encryptApiKey(key: string): string {
  if (!key) return '';
  try {
    if (safeStorage.isEncryptionAvailable()) {
      return 'enc:' + safeStorage.encryptString(key).toString('base64');
    }
  } catch {}
  return key;
}

function decryptApiKey(raw: string): string {
  if (!raw) return '';
  if (raw.startsWith('enc:')) {
    try {
      const buf = Buffer.from(raw.slice(4), 'base64');
      return safeStorage.decryptString(buf);
    } catch {}
  }
  return raw;
}

// ─── Platform URL helpers ─────────────────────────────────────────────────────

function getOpenAICompatibleUrl(platform: string): string {
  switch (platform) {
    case 'deepseek':   return 'https://api.deepseek.com/v1/chat/completions';
    case 'grok':       return 'https://api.x.ai/v1/chat/completions';
    case 'mistral':    return 'https://api.mistral.ai/v1/chat/completions';
    case '9router':    return 'http://localhost:20128/v1/chat/completions';
    case 'openrouter': return 'https://openrouter.ai/api/v1/chat/completions';
    case 'openai':
    default:           return 'https://api.openai.com/v1/chat/completions';
  }
}

/** Resolve API URL - uses baseUrl override if set, otherwise falls back to default */
function resolveApiUrl(platform: string, model: string, apiKey: string, baseUrl: string | null): string {
  if (baseUrl) {
    const base = baseUrl.replace(/\/+$/, '');
    // If baseUrl already points to a full endpoint path, use it as-is
    if (base.endsWith('/chat/completions') || base.match(/\/v\d+\/chat\/completions$/)) {
      return base;
    }
    if (platform === 'gemini') {
      return `${base}/v1beta/models/${model}:generateContent?key=${apiKey}`;
    } else if (platform === 'claude') {
      return `${base}/v1/messages`;
    }
    // If baseUrl already has a version prefix (e.g. /v1), add /chat/completions directly
    if (base.match(/\/v\d+$/)) {
      return `${base}/chat/completions`;
    }
    return `${base}/v1/chat/completions`;
  }
  if (platform === 'gemini') {
    return `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
  } else if (platform === 'claude') {
    return 'https://api.anthropic.com/v1/messages';
  }
  return getOpenAICompatibleUrl(platform);
}

function openaiMessagesToGemini(messages: ChatMessage[]): any[] {
  const contents: any[] = [];
  let systemText = '';
  for (const msg of messages) {
    if (msg.role === 'system') {
      systemText += (systemText ? '\n' : '') + msg.content;
      continue;
    }
    const geminiRole = msg.role === 'assistant' ? 'model' : 'user';
    contents.push({ role: geminiRole, parts: [{ text: msg.content }] });
  }
  if (systemText) {
    contents.unshift(
      { role: 'user', parts: [{ text: `System instruction: ${systemText}` }] },
      { role: 'model', parts: [{ text: 'Understood. I will follow these instructions.' }] },
    );
  }
  return contents;
}

// ─── Fallback ─────────────────────────────────────────────────────────────────

/** Errors without an HTTP answer (timeout, connection refused / reset, DNS) after which another provider may still answer. */
const NETWORK_ERROR_CODES = new Set([
  'ECONNABORTED', 'ETIMEDOUT', 'ESOCKETTIMEDOUT', 'ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN',
  'EHOSTUNREACH', 'ENETUNREACH', 'EPIPE', 'ERR_NETWORK',
]);

export function isQuotaOrRateLimitError(err: any): boolean {
  const code = String(err?.code || '');
  if (code === 'AI_LIMIT' || code === 'AI_QUOTA_EXCEEDED' || code === 'ASSISTANT_QUOTA_EXCEEDED' || code === 'CLOUDFLARE_COOLDOWN') {
    return true;
  }
  const status = Number(err?.response?.status) || 0;
  if (status === 402 || status === 429) return true;
  const msg = String(err?.response?.data?.error?.message || err?.response?.data?.message || err?.message || '').toLowerCase();
  return /quota|rate.?limit|token.?limit|insufficient|credit|billing|exhaust|exceeded|usage.?limit|too many requests|out of.*tokens|hết token|hết hạn mức|vượt hạn mức|cloudflare/.test(msg);
}

/**
 * Whether a failed call may be answered by the assistant's fallback/backup assistant: plugin errors listed in
 * FALLBACK_ERROR_CODES (limit, sign-in, plan, plugin off, timeout) or, for API-key platforms, HTTP 401/402/403/429/5xx,
 * quota/token exhaustion messages, a timeout, or a network error.
 */
export function shouldUseFallback(err: any): boolean {
  const code = err?.code;
  if (code === 'AI_AUTH_EXPIRED' || code === 'AI_CLI_UNSUPPORTED') return true;
  if (isPluginAiErrorCode(code)) return FALLBACK_ERROR_CODES.has(code);
  if (code === AI_SHARED_USE_DISABLED || code === AI_LOOP) return false;
  if (isQuotaOrRateLimitError(err)) return true;
  const status = Number(err?.response?.status ?? err?.status) || 0;
  if (status) return status === 401 || status === 402 || status === 403 || status === 410 || status === 429 || status >= 500;
  if (typeof code === 'string' && NETWORK_ERROR_CODES.has(code)) return true;
  const msg = String(err?.message || '').toLowerCase();
  return /timeout|econn|network|socket|expired|hết hạn|chưa phản hồi|không trả về nội dung|no longer supported|lỗi thời/.test(msg);
}

const USAGE_QUOTA_KEY = 'ai_usage_quota_config_v1';

export interface AIUsageQuotaConfig {
  hourlyTokenLimit: number;
  dailyTokenLimit: number;
  weeklyTokenLimit: number;
  monthlyTokenLimit: number;
  dailyRequestLimit: number;
  perAssistantDailyTokenLimit: number;
  warnAtPercent: number;
  blockWhenExceeded: boolean;
  autoFailoverOnQuota: boolean;
  updatedAt: number;
}

const DEFAULT_USAGE_QUOTA: AIUsageQuotaConfig = {
  hourlyTokenLimit: 0,
  dailyTokenLimit: 0,
  weeklyTokenLimit: 0,
  monthlyTokenLimit: 0,
  dailyRequestLimit: 0,
  perAssistantDailyTokenLimit: 0,
  warnAtPercent: 80,
  blockWhenExceeded: false,
  autoFailoverOnQuota: true,
  updatedAt: 0,
};

export interface AIFailoverEvent {
  at: number;
  fromId: string;
  fromName: string;
  fromModel: string;
  toId: string;
  toName: string;
  toModel: string;
  reason: string;
  feature: string;
}

// ─── Service ──────────────────────────────────────────────────────────────────

class AIAssistantService {
  private static instance: AIAssistantService;
  private assistantCooldowns = new Map<string, { until: number; reason: string; code?: string }>();
  private failoverHistory: AIFailoverEvent[] = [];

  public static getInstance(): AIAssistantService {
    if (!AIAssistantService.instance) AIAssistantService.instance = new AIAssistantService();
    return AIAssistantService.instance;
  }

  private constructor() {}

  // ─── CRUD ────────────────────────────────────────────────────────────────

  public listAssistants(): AIAssistant[] {
    const db = DatabaseService.getInstance();
    const rows = db.query(`SELECT * FROM ai_assistants ORDER BY is_default DESC, updated_at DESC`);
    return rows.map(this.rowToAssistant);
  }

  public getAssistant(id: string): AIAssistant | null {
    const db = DatabaseService.getInstance();
    const rows = db.query(`SELECT * FROM ai_assistants WHERE id = ?`, [id]);
    if (!rows.length) return null;
    const assistant = this.rowToAssistant(rows[0]);
    Logger.info(`[AIAssistant] getAssistant id=${id}, pinnedProductsJson.length=${assistant.pinnedProductsJson?.length || 0}, posIntegrationId=${assistant.posIntegrationId}`);
    return assistant;
  }

  public getDefaultAssistant(): AIAssistant | null {
    const db = DatabaseService.getInstance();
    const rows = db.query(`SELECT * FROM ai_assistants WHERE is_default = 1 AND enabled = 1 AND platform NOT LIKE 'web_%' LIMIT 1`);
    if (rows.length) return this.rowToAssistant(rows[0]);
    // Fallback: first enabled non-web assistant
    const fallback = db.query(`SELECT * FROM ai_assistants WHERE enabled = 1 AND platform NOT LIKE 'web_%' ORDER BY updated_at DESC LIMIT 1`);
    return fallback.length ? this.rowToAssistant(fallback[0]) : null;
  }

  public saveAssistant(data: Partial<AIAssistant> & { name: string; platform: AIPlatform; apiKey: string; model: string }): string {
    const db = DatabaseService.getInstance();
    const id = data.id || uuidv4();
    const now = Date.now();
    // Plugin assistants point at plugin://<pluginId>/<providerId> and never keep an API key.
    const plugin = data.platform === PLUGIN_AI_PLATFORM;
    if (plugin && !parsePluginAiRef(data.baseUrl)) throw new Error(tr('Chưa chọn ứng dụng cung cấp AI cho trợ lý'));
    // If apiKey is the masked placeholder '***', pass it through as-is
    // so the SQL CASE can detect it and preserve the existing key.
    const encrypted = plugin ? '' : (data.apiKey === '***' ? '***' : encryptApiKey(data.apiKey));
    const model = normalizeAIModel(data.platform, data.model);
    // A caller that does not send the field (older builds, forms without it) keeps the saved fallback; never itself.
    let fallbackAssistantId: string | null = null;
    if (data.fallbackAssistantId === undefined) {
      if (data.id) fallbackAssistantId = db.query<any>(`SELECT fallback_assistant_id FROM ai_assistants WHERE id = ?`, [id])[0]?.fallback_assistant_id || null;
    } else {
      const wanted = String(data.fallbackAssistantId ?? '').trim();
      fallbackAssistantId = wanted && wanted !== id ? wanted : null;
    }

    const pinnedJson = data.pinnedProductsJson || '[]';
    Logger.info(`[AIAssistant] saveAssistant id=${id}, posIntegrationId=${data.posIntegrationId || 'null'}, pinnedProductsJson.length=${pinnedJson.length}, pinnedPreview=${pinnedJson.substring(0, 200)}`);

    // If setting as default, unset others
    if (data.isDefault) {
      db.run(`UPDATE ai_assistants SET is_default = 0`);
    }

    db.run(`INSERT INTO ai_assistants (id, name, platform, api_key_encrypted, model, system_prompt, base_url, pos_integration_id, pinned_products_json, max_tokens, temperature, context_message_count, enabled, is_default, fallback_assistant_id, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              name = excluded.name, platform = excluded.platform,
              api_key_encrypted = CASE WHEN excluded.api_key_encrypted = '***' THEN ai_assistants.api_key_encrypted ELSE excluded.api_key_encrypted END,
              model = excluded.model, system_prompt = excluded.system_prompt,
              base_url = excluded.base_url,
              pos_integration_id = excluded.pos_integration_id,
              pinned_products_json = excluded.pinned_products_json,
              max_tokens = excluded.max_tokens, temperature = excluded.temperature,
              context_message_count = excluded.context_message_count,
              enabled = excluded.enabled, is_default = excluded.is_default,
              fallback_assistant_id = excluded.fallback_assistant_id,
              updated_at = excluded.updated_at`,
      [
        id, data.name, data.platform, encrypted, model,
        data.systemPrompt || '', data.baseUrl || null,
        data.posIntegrationId || null,
        pinnedJson,
        data.maxTokens || 1000, data.temperature ?? 0.7,
        data.contextMessageCount || 30,
        data.enabled !== false ? 1 : 0, data.isDefault ? 1 : 0,
        fallbackAssistantId,
        data.id ? now : now, now,
      ]);

    // Verify save: read back and check pinned_products_json
    try {
      const verify = db.query<any>(`SELECT pinned_products_json FROM ai_assistants WHERE id = ?`, [id]);
      const saved = verify[0]?.pinned_products_json || '[]';
      Logger.info(`[AIAssistant] saveAssistant VERIFY: id=${id}, savedPinnedLen=${saved.length}, match=${saved === pinnedJson}`);
    } catch (e: any) {
      Logger.warn(`[AIAssistant] saveAssistant VERIFY failed: ${e.message}`);
    }

    return id;
  }

  public deleteAssistant(id: string): void {
    const db = DatabaseService.getInstance();
    db.run(`DELETE FROM ai_assistant_files WHERE assistant_id = ?`, [id]);
    db.run(`DELETE FROM ai_assistants WHERE id = ?`, [id]);
    // Assistants that fell back to this one get no fallback instead of a dangling id.
    try {
      db.run(`UPDATE ai_assistants SET fallback_assistant_id = NULL WHERE fallback_assistant_id = ?`, [id]);
    } catch {}
  }

  // ─── Files ──────────────────────────────────────────────────────────────

  public getFiles(assistantId: string): AIAssistantFile[] {
    const db = DatabaseService.getInstance();
    const rows = db.query(`SELECT * FROM ai_assistant_files WHERE assistant_id = ? ORDER BY created_at DESC`, [assistantId]);
    return rows.map((r: any) => ({
      id: r.id,
      assistantId: r.assistant_id,
      fileName: r.file_name,
      filePath: r.file_path,
      fileSize: r.file_size,
      contentText: r.content_text || '',
      createdAt: r.created_at,
    }));
  }

  public addFile(assistantId: string, fileName: string, filePath: string, fileSize: number, contentText: string): number {
    const db = DatabaseService.getInstance();
    db.run(
      `INSERT INTO ai_assistant_files (assistant_id, file_name, file_path, file_size, content_text, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [assistantId, fileName, filePath, fileSize, contentText, Date.now()]
    );
    const rows = db.query<any>(`SELECT last_insert_rowid() as id`);
    return rows[0]?.id || 0;
  }

  public removeFile(fileId: number): void {
    DatabaseService.getInstance().run(`DELETE FROM ai_assistant_files WHERE id = ?`, [fileId]);
  }

  // ─── AI API Calls ────────────────────────────────────────────────────────

  /**
   * Build full system prompt with knowledge base + POS products
   * @param forWorkflow - If true, append structured JSON output instructions for workflow auto-reply
   */
  private async buildSystemPrompt(assistant: AIAssistant, forWorkflow: boolean = false): Promise<string> {
    const parts: string[] = [];

    // 1. Custom system prompt
    if (assistant.systemPrompt) parts.push(assistant.systemPrompt);

    // 2. Knowledge base files
    const files = this.getFiles(assistant.id);
    if (files.length > 0) {
      const kbText = files
        .filter(f => f.contentText.trim())
        .map(f => `--- ${f.fileName} ---\n${f.contentText}`)
        .join('\n\n');
      if (kbText) {
        parts.push(`\n\n[Kiến thức tham khảo]\n${kbText}`);
      }
    }

    // 3. POS product data - prefer pinned products, fallback to live fetch
    let pinnedProducts: any[] = [];
    try { pinnedProducts = JSON.parse(assistant.pinnedProductsJson || '[]'); } catch {}

    Logger.info(`[AIAssistant] buildSystemPrompt: pinnedProducts=${pinnedProducts.length}, posIntegrationId=${assistant.posIntegrationId}, forWorkflow=${forWorkflow}`);

    if (pinnedProducts.length > 0) {
      // Use user-curated pinned products
      const productList = pinnedProducts.map((p: any) => {
        const name = p.name || p._name || '';
        const price = p.price || p._price || 'N/A';
        const sku = p.code || p._code || 'N/A';
        const imgUrl = p.image || p._image || '';
        return `- ${name} | Giá: ${price} | SKU: ${sku}${imgUrl ? ` | Ảnh: ${imgUrl}` : ''}`;
      }).join('\n');
      parts.push(`\n\n[Danh sách sản phẩm (${pinnedProducts.length} SP đã chọn)]\n${productList}`);
    } else if (assistant.posIntegrationId) {
      // Fallback: live fetch from POS (legacy behavior)
      try {
        const result = await IntegrationRegistry.executeAction(
          assistant.posIntegrationId, 'lookupProduct', { keyword: '', limit: 50 }
        );
        if (result && Array.isArray(result.products) && result.products.length > 0) {
          const productList = result.products.slice(0, 50).map((p: any) => {
            const name = p.name || p.productName || '';
            const price = p.price || p.basePrice || 'N/A';
            const sku = p.code || p.sku || 'N/A';
            const imgUrl = p.imageUrl || p.image?.src || p.images?.[0]?.src || p.images?.[0]?.url
              || p.image_url || p.image || p.smallImage || p.thumbnail || '';
            return `- ${name} | Giá: ${price} | SKU: ${sku}${imgUrl ? ` | Ảnh: ${imgUrl}` : ''}`;
          }).join('\n');
          parts.push(`\n\n[Danh sách sản phẩm]\n${productList}`);
        }
      } catch (e: any) {
        Logger.warn(`[AIAssistant] Failed to load POS products: ${e.message}`);
      }
    }

    // 4. Workflow auto-reply: structured JSON output + natural conversational tone
    if (forWorkflow) {
      parts.push(`

[QUY TẮC TRẢ LỜI - BẮT BUỘC TUÂN THỦ 100%]

1. PHONG CÁCH: Trả lời tự nhiên như người thật đang chat. Ngắn gọn, thân thiện, KHÔNG dùng markdown, KHÔNG dùng bullet/numbering, KHÔNG dùng emoji quá nhiều.

2. CHIA CÂU: Mỗi ý tách riêng thành 1 câu ngắn gọn (mỗi câu là 1 tin nhắn chat riêng). KHÔNG dồn hết mọi thứ vào 1 đoạn dài. Tưởng tượng bạn đang nhắn tin trên điện thoại - mỗi lần gửi 1-2 câu ngắn.

3. HÌNH ẢNH: Nếu trong dữ liệu kiến thức/sản phẩm có link ảnh (URL bắt đầu bằng http:// hoặc https:// và kết thúc bằng .jpg, .jpeg, .png, .gif, .webp hoặc chứa /image), hãy trả về dạng image. Chỉ gửi ảnh khi thực sự liên quan đến câu hỏi.

4. ĐỊNH DẠNG ĐẦU RA: BẮT BUỘC trả về JSON array, KHÔNG trả về text thuần. Mỗi phần tử có dạng:
   - Tin nhắn text: {"type": "text", "content": "Nội dung tin nhắn"}
   - Hình ảnh: {"type": "image", "content": ["url_ảnh_1", "url_ảnh_2"]}

VÍ DỤ ĐẦU RA ĐÚNG:
[
  {"type": "text", "content": "Chào bạn!"},
  {"type": "text", "content": "Sản phẩm A giá 240.000đ nha"},
  {"type": "image", "content": ["https://example.com/product-a.jpg"]},
  {"type": "text", "content": "Bạn cần tư vấn thêm gì không?"}
]

5. KHÔNG BAO GIỜ trả về text thường. LUÔN LUÔN trả về JSON array như trên.`);
    }

    return parts.join('\n');
  }

  private isAssistantInCooldown(assistantId: string): { until: number; reason: string; code?: string } | null {
    const entry = this.assistantCooldowns.get(assistantId);
    if (!entry) return null;
    if (entry.until <= Date.now()) {
      this.assistantCooldowns.delete(assistantId);
      return null;
    }
    return entry;
  }

  private markAssistantCooldown(assistantId: string, err: any): void {
    const rawMsg = String(err?.response?.data?.error?.message || err?.message || err?.code || '');
    const isUnsupported = err?.status === 410 || err?.code === 'AI_CLI_UNSUPPORTED' || /no longer supported|lỗi thời/i.test(rawMsg);
    const quotaLike = isQuotaOrRateLimitError(err);
    const ttlMs = isUnsupported ? 6 * 60 * 60 * 1000 : quotaLike ? 15 * 60 * 1000 : 3 * 60 * 1000;
    const reason = (rawMsg || 'Rate limit / Quota').slice(0, 180);
    this.assistantCooldowns.set(assistantId, {
      until: Date.now() + ttlMs,
      reason,
      code: err?.code ? String(err.code) : undefined,
    });
  }

  public clearAssistantCooldowns(assistantId?: string): void {
    if (assistantId) this.assistantCooldowns.delete(assistantId);
    else this.assistantCooldowns.clear();
    EventBroadcaster.emit('ai:usageUpdated', { reason: 'cooldown_cleared' });
  }

  /** Check synchronously whether a backup candidate is actually ready (authenticated / not in Cloudflare cooldown). */
  private isBackupCandidateReady(a: AIAssistant): boolean {
    const plat = String(a.platform || '');
    // Legacy web_* sessions are deprecated (blocked by Cloudflare/Google WebView) — never fail over to them
    if (plat.startsWith('web_')) return false;
    if (plat.startsWith('cli_')) {
      const cliProv = cliProviderFromPlatform(plat);
      if (!cliProv) return false;
      const st = AICliService.getInstance().listCliStatuses().find((s) => s.provider === cliProv);
      return Boolean(st?.installed && st?.loggedIn);
    }
    if (plat === PLUGIN_AI_PLATFORM) return true;
    return Boolean(a.apiKey && a.apiKey.trim().length > 0);
  }

  private buildCandidateChain(primary: AIAssistant, quota: AIUsageQuotaConfig): AIAssistant[] {
    const seen = new Set<string>();
    const chain: AIAssistant[] = [];
    const pushIfValid = (a: AIAssistant | null | undefined, isPrimary = false) => {
      if (!a || !a.enabled || seen.has(a.id)) return;
      if (!isPrimary && !this.isBackupCandidateReady(a)) return;
      seen.add(a.id);
      chain.push(a);
    };

    pushIfValid(primary, true);

    if (primary.fallbackAssistantId && primary.fallbackAssistantId !== primary.id) {
      pushIfValid(this.getAssistant(primary.fallbackAssistantId), false);
    }

    if (quota.autoFailoverOnQuota !== false) {
      const others = this.listAssistants().filter((a) => a.enabled && !seen.has(a.id) && this.isBackupCandidateReady(a));
      // Prefer non-cooldown API & CLI models first, then other healthy assistants, then cooldown candidates last
      others.sort((a, b) => {
        const aCd = this.isAssistantInCooldown(a.id) ? 1 : 0;
        const bCd = this.isAssistantInCooldown(b.id) ? 1 : 0;
        if (aCd !== bCd) return aCd - bCd;
        const aWeb = String(a.platform || '').startsWith('web_') ? 1 : 0;
        const bWeb = String(b.platform || '').startsWith('web_') ? 1 : 0;
        if (aWeb !== bWeb) return aWeb - bWeb;
        return (b.isDefault ? 1 : 0) - (a.isDefault ? 1 : 0);
      });
      for (const a of others) pushIfValid(a, false);
    }

    // If primary is already in cooldown or over per-assistant cap and healthy backups exist, try healthy backups first
    const primaryCooldown = this.isAssistantInCooldown(primary.id);
    if (chain.length > 1 && primaryCooldown) {
      const withoutPrimary = chain.slice(1).filter((a) => !this.isAssistantInCooldown(a.id));
      const cooldownOthers = chain.slice(1).filter((a) => Boolean(this.isAssistantInCooldown(a.id)));
      return [...withoutPrimary, primary, ...cooldownOthers];
    }
    return chain;
  }

  /**
   * Call the assistant's model with automatic multi-model backup failover when token quota / rate limit / error occurs.
   */
  private async callLLM(
    assistant: AIAssistant,
    messages: ChatMessage[],
    maxTokensOverride: number | undefined,
    temperatureOverride: number | undefined,
    origin: AiRequestOrigin,
  ): Promise<{ result: string; totalTokens: number; promptTokens: number; completionTokens: number; usedAssistantName?: string; usedModel?: string; failoverFrom?: string }> {
    const quota = this.getUsageQuotaConfig();
    const candidates = this.buildCandidateChain(assistant, quota);
    const activity = AIActivityService.getInstance();
    const startTs = Date.now();
    let lastError: any = null;
    let firstError: any = null;
    const attempts: Array<{ name: string; model: string; error: string }> = [];

    activity.record({
      kind: 'llm',
      status: 'running',
      title: `Đang gọi ${assistant.name} (${assistant.model || assistant.platform})`,
      detail: `Tác vụ: ${origin?.feature || 'chat'} · Chuỗi khả dụng: ${candidates.length} model`,
      channel: origin?.channel || 'system',
      platform: assistant.platform,
      model: assistant.model || assistant.platform,
    });

    for (let i = 0; i < candidates.length; i++) {
      const candidate = candidates[i];
      const stepStart = Date.now();
      try {
        const res = await this.callAssistantModel(candidate, messages, maxTokensOverride, temperatureOverride, origin);
        const latencyMs = Date.now() - stepStart;
        if (candidate.id !== assistant.id) {
          const reason = String(firstError?.message || lastError?.message || 'Hết hạn mức / lỗi model chính').slice(0, 140);
          const ev: AIFailoverEvent = {
            at: Date.now(),
            fromId: assistant.id,
            fromName: assistant.name,
            fromModel: assistant.model || assistant.platform,
            toId: candidate.id,
            toName: candidate.name,
            toModel: candidate.model || candidate.platform,
            reason,
            feature: origin?.feature || 'chat',
          };
          this.failoverHistory.unshift(ev);
          if (this.failoverHistory.length > 30) this.failoverHistory.length = 30;
          EventBroadcaster.emit('ai:modelFailover', ev);
          activity.record({
            kind: 'failover',
            status: 'warning',
            title: `Tự động chuyển ${assistant.name} → ${candidate.name}`,
            detail: `${reason} · Phản hồi OK (${latencyMs}ms)`,
            channel: origin?.channel || 'system',
            platform: candidate.platform,
            model: candidate.model || candidate.platform,
            latencyMs,
            tokens: res.totalTokens,
          });
          Logger.warn(`[AIAssistant] Auto-failover "${assistant.name}" → "${candidate.name}" (${ev.toModel}) reason="${reason}"`);
          return { ...res, usedAssistantName: candidate.name, usedModel: candidate.model || candidate.platform, failoverFrom: assistant.name };
        }
        activity.record({
          kind: 'llm',
          status: 'success',
          title: `${candidate.name} phản hồi thành công`,
          detail: `${origin?.feature || 'chat'} · ${res.totalTokens.toLocaleString()} tokens`,
          channel: origin?.channel || 'system',
          platform: candidate.platform,
          model: candidate.model || candidate.platform,
          latencyMs,
          tokens: res.totalTokens,
        });
        return { ...res, usedAssistantName: candidate.name, usedModel: candidate.model || candidate.platform };
      } catch (err: any) {
        const errMsg = String(err?.response?.data?.error?.message || err?.message || err);
        attempts.push({ name: candidate.name, model: candidate.model || candidate.platform, error: errMsg });
        if (!firstError) firstError = err;
        lastError = err;
        const canContinue = i < candidates.length - 1 && shouldUseFallback(err);
        if (canContinue) {
          this.markAssistantCooldown(candidate.id, err);
          Logger.warn(`[AIAssistant] "${candidate.name}" (${candidate.model}) failed (${err?.code || err?.response?.status || errMsg}), switching to backup candidate...`);
          continue;
        }
        break;
      }
    }

    const totalMs = Date.now() - startTs;
    const summaryMsg = attempts.length > 1
      ? `${attempts[0].name}: ${attempts[0].error} (đã thử thêm ${attempts.length - 1} model dự phòng nhưng đều lỗi)`
      : (attempts[0]?.error || firstError?.message || lastError?.message || tr('Tất cả model AI đều không phản hồi'));

    activity.record({
      kind: 'llm',
      status: 'error',
      title: `Gọi AI thất bại (${assistant.name})`,
      detail: summaryMsg.slice(0, 260),
      channel: origin?.channel || 'system',
      platform: assistant.platform,
      model: assistant.model || assistant.platform,
      latencyMs: totalMs,
    });
    throw new Error(summaryMsg);
  }

  /** Inspect & optionally live-ping every AI model (API Keys, Local CLIs, Web Accounts). */
  public async healthCheckAll(livePing = false): Promise<{
    success: boolean;
    items: Array<{
      id: string;
      name: string;
      platform: string;
      model: string;
      kind: 'api' | 'cli' | 'web' | 'plugin';
      isDefault: boolean;
      status: 'ok' | 'warning' | 'error' | 'not_logged_in';
      latencyMs: number;
      detail: string;
    }>;
    cliStatuses: any[];
    webSessions: any[];
    summary: string;
  }> {
    const cliStatuses = AICliService.getInstance().listCliStatuses();
    const webSessions = await AIWebLoginService.getInstance().listSessions();
    const assistants = this.listAssistants().filter((a) => a.enabled);
    const items: Array<{
      id: string;
      name: string;
      platform: string;
      model: string;
      kind: 'api' | 'cli' | 'web' | 'plugin';
      isDefault: boolean;
      status: 'ok' | 'warning' | 'error' | 'not_logged_in';
      latencyMs: number;
      detail: string;
    }> = [];

    for (const a of assistants) {
      const plat = String(a.platform || '');
      const t0 = Date.now();
      if (plat.startsWith('cli_')) {
        const prov = cliProviderFromPlatform(plat);
        const st = cliStatuses.find((s) => s.provider === prov);
        if (!st?.installed) {
          items.push({ id: a.id, name: a.name, platform: plat, model: a.model, kind: 'cli', isDefault: a.isDefault, status: 'error', latencyMs: 0, detail: `Chưa cài CLI (${st?.installCmd || ''})` });
        } else if (!st.loggedIn) {
          items.push({ id: a.id, name: a.name, platform: plat, model: a.model, kind: 'cli', isDefault: a.isDefault, status: 'not_logged_in', latencyMs: 0, detail: 'CLI đã cài nhưng chưa đăng nhập bằng mã thiết bị' });
        } else if (livePing && prov) {
          try {
            const res = await AICliService.getInstance().completeViaCli(prov, a.model || 'auto', [{ role: 'user', content: 'Trả lời 2 từ: OK sẵn sàng' }]);
            items.push({ id: a.id, name: a.name, platform: plat, model: res.model || a.model, kind: 'cli', isDefault: a.isDefault, status: 'ok', latencyMs: Date.now() - t0, detail: `Phản hồi thật OK (${res.totalTokens} tokens): "${res.result.slice(0, 60)}"` });
          } catch (e: any) {
            items.push({ id: a.id, name: a.name, platform: plat, model: a.model, kind: 'cli', isDefault: a.isDefault, status: 'error', latencyMs: Date.now() - t0, detail: e?.message || String(e) });
          }
        } else {
          items.push({ id: a.id, name: a.name, platform: plat, model: a.model, kind: 'cli', isDefault: a.isDefault, status: 'ok', latencyMs: 0, detail: st.accountHint || 'CLI sẵn sàng (không Cloudflare)' });
        }
      } else if (plat.startsWith('web_')) {
        const prov = providerFromPlatform(plat);
        const ses = webSessions.find((s) => s.provider === prov);
        const inCd = prov ? AIWebLoginService.getInstance().isProviderInCooldown(prov) : false;
        if (!ses?.loggedIn) {
          items.push({ id: a.id, name: a.name, platform: plat, model: a.model, kind: 'web', isDefault: a.isDefault, status: 'not_logged_in', latencyMs: 0, detail: 'Chưa đăng nhập phiên Web' });
        } else if (inCd) {
          items.push({ id: a.id, name: a.name, platform: plat, model: a.model, kind: 'web', isDefault: a.isDefault, status: 'warning', latencyMs: 0, detail: 'Đang tạm nghỉ do Cloudflare xác minh — nên dùng API Key hoặc CLI' });
        } else {
          items.push({ id: a.id, name: a.name, platform: plat, model: a.model, kind: 'web', isDefault: a.isDefault, status: 'ok', latencyMs: 0, detail: `Đã đăng nhập (${ses.accountLabel || 'Web session'})` });
        }
      } else if (plat === PLUGIN_AI_PLATFORM) {
        items.push({ id: a.id, name: a.name, platform: plat, model: a.model, kind: 'plugin', isDefault: a.isDefault, status: 'ok', latencyMs: 0, detail: 'Kết nối qua Plugin AI' });
      } else {
        if (!a.apiKey) {
          items.push({ id: a.id, name: a.name, platform: plat, model: a.model, kind: 'api', isDefault: a.isDefault, status: 'error', latencyMs: 0, detail: 'Thiếu API Key' });
        } else if (livePing) {
          try {
            const res = await requestAICompletion({
              platform: plat,
              model: a.model,
              apiKey: a.apiKey,
              baseUrl: a.baseUrl,
              messages: [{ role: 'user', content: 'Trả lời 1 từ: OK' }],
              maxTokens: 16,
              temperature: 0,
            });
            items.push({ id: a.id, name: a.name, platform: plat, model: res.model || a.model, kind: 'api', isDefault: a.isDefault, status: 'ok', latencyMs: Date.now() - t0, detail: `API phản hồi OK (${res.totalTokens} tokens)` });
          } catch (e: any) {
            const msg = String(e?.response?.data?.error?.message || e?.message || e);
            items.push({ id: a.id, name: a.name, platform: plat, model: a.model, kind: 'api', isDefault: a.isDefault, status: 'error', latencyMs: Date.now() - t0, detail: msg.slice(0, 180) });
          }
        } else {
          items.push({ id: a.id, name: a.name, platform: plat, model: a.model, kind: 'api', isDefault: a.isDefault, status: 'ok', latencyMs: 0, detail: 'API Key đã lưu (bấm "Ping thử tất cả" để kiểm tra sống)' });
        }
      }
    }

    const okCount = items.filter((i) => i.status === 'ok').length;
    const readyClis = cliStatuses.filter((c) => c.installed && c.loggedIn).length;
    const summary = `Kiểm tra xong ${items.length} trợ lý (${okCount} sẵn sàng) · ${readyClis} CLI chính chủ sẵn sàng trên máy.`;
    AIActivityService.getInstance().record({
      kind: 'health',
      status: okCount > 0 ? 'success' : 'warning',
      title: livePing ? 'Đã Ping kiểm tra toàn bộ kết nối AI' : 'Đã quét trạng thái kết nối AI',
      detail: summary,
      channel: 'system',
    });

    return { success: true, items, cliStatuses, webSessions, summary };
  }

  /** Enabled fallback assistant for this failure, or null (none set, itself, disabled, or an error any assistant would repeat). */
  private fallbackFor(assistant: AIAssistant, err: any): AIAssistant | null {
    const id = assistant.fallbackAssistantId;
    if (!id || id === assistant.id || !shouldUseFallback(err)) return null;
    const fallback = this.getAssistant(id);
    return fallback?.enabled ? fallback : null;
  }

  /** A plugin that asks for an assistant its own provider serves would wait on its own backend until the deadline. */
  private assertNotOwnProvider(assistant: AIAssistant, origin: AiRequestOrigin): void {
    const ref = parsePluginAiRef(assistant.baseUrl);
    if (!ref || !origin.callerPluginId || origin.callerPluginId !== ref.pluginId) return;
    const err: any = new Error(tr('Ứng dụng không thể gọi trợ lý do chính nó cung cấp'));
    err.code = AI_LOOP;
    throw err;
  }

  /** An assistant on a personal plugin provider (not `sharedUse`) serves the owner's own features, not employees or API keys. */
  private assertSharedUse(assistant: AIAssistant, origin: AiRequestOrigin): void {
    if (origin.feature !== 'employee' && origin.feature !== 'api') return;
    const ref = parsePluginAiRef(assistant.baseUrl);
    let shared = false;
    try {
      shared = !!ref && !!getPluginAiBridge()?.providers()
        .some(p => p.pluginId === ref.pluginId && p.providerId === ref.providerId && p.sharedUse);
    } catch {}
    // A provider the platform does not list counts as personal: refuse rather than guess.
    if (shared) return;
    const err: any = new Error(tr('Trợ lý này dùng gói AI cá nhân trên máy Boss, chưa bật cho nhân viên và phần mềm ngoài'));
    err.code = AI_SHARED_USE_DISABLED;
    throw err;
  }

  /** One call to one assistant's model (no fallback); logs usage when it answers. */
  private async callAssistantModel(
    assistant: AIAssistant,
    messages: ChatMessage[],
    maxTokensOverride: number | undefined,
    temperatureOverride: number | undefined,
    origin: AiRequestOrigin,
  ): Promise<{ result: string; totalTokens: number; promptTokens: number; completionTokens: number }> {
    if (assistant.platform === PLUGIN_AI_PLATFORM) {
      this.assertNotOwnProvider(assistant, origin);
      this.assertSharedUse(assistant, origin);
    }
    this.enforceQuotaBeforeCall(origin, assistant);
    const maxTokens = maxTokensOverride || assistant.maxTokens || 1000;
    const temperature = typeof temperatureOverride === 'number' && Number.isFinite(temperatureOverride)
      ? temperatureOverride
      : (assistant.temperature ?? 0.7);
    const model = assistant.model;

    // Debug: log request info
    const keyPreview = assistant.apiKey ? `${assistant.apiKey.substring(0, 8)}...${assistant.apiKey.substring(assistant.apiKey.length - 4)}` : '(empty)';
    Logger.info(`[AIAssistant] callLLM → platform=${assistant.platform}, model=${model}${model !== assistant.model ? ` (normalized from ${assistant.model})` : ''}, keyPreview=${keyPreview}, maxTokens=${maxTokens}`);

    let result = '';
    let promptTokens = 0;
    let completionTokens = 0;
    let totalTokens = 0;
    let answeredModel = '';

    try {
      const response = await requestAICompletion({
        platform: assistant.platform,
        model,
        apiKey: assistant.apiKey,
        messages,
        maxTokens,
        temperature,
        baseUrl: assistant.baseUrl,
        origin: { ...origin, assistantId: assistant.id, assistantName: assistant.name },
      });
      result = response.result;
      promptTokens = response.promptTokens;
      completionTokens = response.completionTokens;
      totalTokens = response.totalTokens;
      answeredModel = response.model;
    } catch (err: any) {
      // Enhanced error logging
      const status = err.response?.status;
      const errData = err.response?.data;
      const errMsg = errData?.error?.message || errData?.error || errData?.message || err.message;
      Logger.error(`[AIAssistant] callLLM FAILED → status=${status}, platform=${assistant.platform}, model=${assistant.model}, error=${JSON.stringify(errMsg)}, fullResponse=${JSON.stringify(errData)?.substring(0, 1000)}`);
      throw err;
    }

    // Log usage to DB (an empty model = the plugin provider's default: log the model that answered)
    try {
      const fullPrompt = messages.map(m => m.content).join('\n---\n');
      this.logUsage(assistant.id, assistant.name, assistant.platform, assistant.model || answeredModel,
        fullPrompt.substring(0, 5000),
        result.substring(0, 5000),
        promptTokens || (fullPrompt ? Math.max(1, Math.ceil(fullPrompt.length / 4)) : 0),
        completionTokens || (result ? Math.max(1, Math.ceil(result.length / 4)) : 0),
        totalTokens,
        origin);
    } catch {}

    return { result, totalTokens, promptTokens, completionTokens };
  }

  // ─── Public AI methods ──────────────────────────────────────────────────

  /**
   * Suggest reply sentences from the conversation history. `count` = number of sentences (1..5; the compose box default is 3, set in the AI suggestions menu);
   * if not passed (API, old employee builds) = 5 as before.
   */
  public async getSuggestions(assistantId: string, chatHistory: Array<{ role: string; content: string }>, count?: number, origin?: AiRequestOrigin): Promise<string[]> {
    const assistant = this.getAssistant(assistantId);
    if (!assistant || !assistant.enabled) return [];

    const wanted = normalizeSuggestionCount(count);
    const contextCount = assistant.contextMessageCount || 30;
    const recentSlice = chatHistory.slice(-contextCount);
    // Enrich suggestions with top-3 relevant local RAG knowledge snippets (if any match)
    let systemContent = suggestionSystemPrompt(wanted);
    try {
      const lastCustomerText = recentSlice.filter((m) => m.role === 'user').slice(-3).map((m) => m.content).join(' ');
      if (lastCustomerText.trim()) {
        const db = DatabaseService.getInstance();
        const channel = origin?.channel || origin?.accountId
          ? db.normalizeAIChannel(origin?.channel, origin?.accountId)
          : undefined;
        const snippets = KnowledgeRagService.getInstance().retrieveForQuery(lastCustomerText, {
          topK: 3,
          maxChars: 1800,
          assistantId,
          channel,
        });
        if (snippets.length > 0) {
          systemContent +=
            '\n\nThông tin tham khảo từ Kho tri thức nội bộ (ưu tiên dùng khi trả lời khách):\n' +
            snippets.map((s, idx) => `[${idx + 1}] ${s.title}: ${s.excerpt}`).join('\n');
        }
      }
    } catch {}
    // Do NOT use buildSystemPrompt() here, because the assistant system prompt may override
    // the suggest instruction (especially with FREE models). Use only the plain instruction.
    const messages: ChatMessage[] = [
      { role: 'system', content: systemContent },
      ...recentSlice.map(m => ({
        role: m.role as 'user' | 'assistant',
        content: m.content,
      })),
    ];

    try {
      const { result } = await this.callLLM(assistant, messages, 1000, undefined, origin ?? { feature: 'suggestions' });
      Logger.info(`[AIAssistant] getSuggestions raw result: ${result}`);
      const suggestions = parseSuggestionResult(result, wanted);
      Logger.info(`[AIAssistant] getSuggestions parsed ${suggestions.length}/${wanted} suggestions: ${JSON.stringify(suggestions)}`);
      return suggestions;
    } catch (e: any) {
      // A refusal must reach the employee / API / plugin caller; any other failure just means "no suggestions".
      if (e?.code === AI_SHARED_USE_DISABLED || e?.code === AI_LOOP) throw e;
      Logger.error(`[AIAssistant] getSuggestions error: ${e.message}`);
      return [];
    }
  }

  /**
   * Direct chat with AI assistant
   * @param structured - If true, use structured JSON output rules (text/image segments) same as workflow
   */
  public async chat(assistantId: string, conversationMessages: Array<{ role: string; content: string }>, structured: boolean = false, maxTokensOverride?: number, origin?: AiRequestOrigin): Promise<{ result: string; totalTokens: number; promptTokens: number; completionTokens: number; usedAssistantName?: string; usedModel?: string; failoverFrom?: string }> {
    const assistant = this.getAssistant(assistantId);
    if (!assistant) throw new Error(tr('Trợ lý AI không tồn tại'));
    if (!assistant.enabled) throw new Error(tr('Trợ lý AI đã bị tắt'));

    const systemPrompt = await this.buildSystemPrompt(assistant, structured);
    const messages: ChatMessage[] = [
      { role: 'system', content: systemPrompt },
      ...conversationMessages.map(m => ({
        role: m.role as 'user' | 'assistant',
        content: m.content,
      })),
    ];

    return await this.callLLM(assistant, messages, maxTokensOverride, undefined, origin ?? { feature: 'chat' });
  }

  /**
   * Chat with the assistant's model/API key but ONLY the caller's messages (no persona / knowledge
   * system prompt) - for tools that bring their own detailed system prompt (AI Workflow Builder).
   */
  public async chatRaw(
    assistantId: string,
    messages: Array<{ role: string; content: string }>,
    opts: { maxTokens?: number; temperature?: number } = {},
    origin?: AiRequestOrigin,
  ): Promise<{ result: string; totalTokens: number; promptTokens: number; completionTokens: number; usedAssistantName?: string; usedModel?: string; failoverFrom?: string }> {
    const assistant = this.getAssistant(assistantId);
    if (!assistant) throw new Error(tr('Trợ lý AI không tồn tại'));
    if (!assistant.enabled) throw new Error(tr('Trợ lý AI đã bị tắt'));
    const chatMessages: ChatMessage[] = messages
      .filter(m => m && typeof m.content === 'string' && m.content.trim())
      .map(m => ({ role: (m.role === 'system' || m.role === 'assistant' ? m.role : 'user') as ChatMessage['role'], content: m.content }));
    return await this.callLLM(assistant, chatMessages, opts.maxTokens, opts.temperature, origin ?? { feature: 'chat' });
  }

  /**
   * Chat with AI assistant for workflow auto-reply.
   * Uses structured JSON output format (text/image segments) + natural conversational tone.
   */
  public async chatForWorkflow(assistantId: string, conversationMessages: Array<{ role: string; content: string }>, origin?: AiRequestOrigin): Promise<{ result: string; totalTokens: number; promptTokens: number; completionTokens: number; usedAssistantName?: string; usedModel?: string; failoverFrom?: string }> {
    const assistant = this.getAssistant(assistantId);
    if (!assistant) throw new Error(tr('Trợ lý AI không tồn tại'));
    if (!assistant.enabled) throw new Error(tr('Trợ lý AI đã bị tắt'));

    const systemPrompt = await this.buildSystemPrompt(assistant, true);
    const messages: ChatMessage[] = [
      { role: 'system', content: systemPrompt },
      ...conversationMessages.map(m => ({
        role: m.role as 'user' | 'assistant',
        content: m.content,
      })),
    ];

    return await this.callLLM(assistant, messages, undefined, undefined, origin ?? { feature: 'workflow' });
  }

  /**
   * Test API key / connection. Tests THIS assistant only: answering with its fallback would make a broken one look fine.
   */
  public async testConnection(assistantId: string, origin?: AiRequestOrigin): Promise<{ success: boolean; message: string }> {
    const assistant = this.getAssistant(assistantId);
    if (!assistant) return { success: false, message: tr('Không tìm thấy trợ lý') };

    try {
      const { result } = await this.callAssistantModel(assistant, [
        { role: 'user', content: 'Xin chào, đây là tin nhắn test. Trả lời ngắn gọn.' }
      ], 50, undefined, origin ?? { feature: 'test' });
      this.assistantCooldowns.delete(assistant.id);
      return { success: true, message: result ? tr('Kết nối thành công! AI trả lời: "{{v1}}"', { v1: result.substring(0, 80) }) : tr('Kết nối thành công') };
    } catch (e: any) {
      return { success: false, message: tr('Lỗi kết nối: {{v1}}', { v1: e.response?.data?.error?.message || e.message }) };
    }
  }

  // ─── Usage logging, quota & reporting ─────────────────────────────────

  public getUsageQuotaConfig(): AIUsageQuotaConfig {
    try {
      const raw = DatabaseService.getInstance().getSetting(USAGE_QUOTA_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          hourlyTokenLimit: Math.max(0, Number(parsed.hourlyTokenLimit) || 0),
          dailyTokenLimit: Math.max(0, Number(parsed.dailyTokenLimit) || 0),
          weeklyTokenLimit: Math.max(0, Number(parsed.weeklyTokenLimit) || 0),
          monthlyTokenLimit: Math.max(0, Number(parsed.monthlyTokenLimit) || 0),
          dailyRequestLimit: Math.max(0, Number(parsed.dailyRequestLimit) || 0),
          perAssistantDailyTokenLimit: Math.max(0, Number(parsed.perAssistantDailyTokenLimit) || 0),
          warnAtPercent: Math.min(99, Math.max(10, Number(parsed.warnAtPercent) || 80)),
          blockWhenExceeded: Boolean(parsed.blockWhenExceeded),
          autoFailoverOnQuota: parsed.autoFailoverOnQuota !== false,
          updatedAt: Number(parsed.updatedAt) || 0,
        };
      }
    } catch {}
    return { ...DEFAULT_USAGE_QUOTA };
  }

  public saveUsageQuotaConfig(partial: Partial<AIUsageQuotaConfig>): AIUsageQuotaConfig {
    const current = this.getUsageQuotaConfig();
    const next: AIUsageQuotaConfig = {
      hourlyTokenLimit: partial.hourlyTokenLimit !== undefined ? Math.max(0, Number(partial.hourlyTokenLimit) || 0) : current.hourlyTokenLimit,
      dailyTokenLimit: partial.dailyTokenLimit !== undefined ? Math.max(0, Number(partial.dailyTokenLimit) || 0) : current.dailyTokenLimit,
      weeklyTokenLimit: partial.weeklyTokenLimit !== undefined ? Math.max(0, Number(partial.weeklyTokenLimit) || 0) : current.weeklyTokenLimit,
      monthlyTokenLimit: partial.monthlyTokenLimit !== undefined ? Math.max(0, Number(partial.monthlyTokenLimit) || 0) : current.monthlyTokenLimit,
      dailyRequestLimit: partial.dailyRequestLimit !== undefined ? Math.max(0, Number(partial.dailyRequestLimit) || 0) : current.dailyRequestLimit,
      perAssistantDailyTokenLimit: partial.perAssistantDailyTokenLimit !== undefined ? Math.max(0, Number(partial.perAssistantDailyTokenLimit) || 0) : current.perAssistantDailyTokenLimit,
      warnAtPercent: partial.warnAtPercent !== undefined ? Math.min(99, Math.max(10, Number(partial.warnAtPercent) || 80)) : current.warnAtPercent,
      blockWhenExceeded: partial.blockWhenExceeded !== undefined ? Boolean(partial.blockWhenExceeded) : current.blockWhenExceeded,
      autoFailoverOnQuota: partial.autoFailoverOnQuota !== undefined ? Boolean(partial.autoFailoverOnQuota) : current.autoFailoverOnQuota,
      updatedAt: Date.now(),
    };
    DatabaseService.getInstance().setSetting(USAGE_QUOTA_KEY, JSON.stringify(next));
    EventBroadcaster.emit('ai:usageUpdated', { reason: 'quota_saved' });
    return next;
  }

  private getAssistantTodayTokens(assistantId: string): number {
    try {
      const db = DatabaseService.getInstance();
      const now = new Date();
      const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      const row = db.queryOne<any>(
        `SELECT COALESCE(SUM(total_tokens), 0) as t_tok FROM ai_usage_logs WHERE assistant_id = ? AND created_at >= ?`,
        [assistantId, dayStart],
      );
      return Number(row?.t_tok) || 0;
    } catch {
      return 0;
    }
  }

  private getWindowUsageSummary() {
    const db = DatabaseService.getInstance();
    const now = new Date();
    const hourStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours()).getTime();
    const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    // Week starts Monday 00:00 local time
    const dow = (now.getDay() + 6) % 7;
    const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dow).getTime();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();

    const queryWindow = (sinceTs: number) => {
      const row = db.queryOne<any>(
        `SELECT COUNT(*) as reqs, COALESCE(SUM(prompt_tokens),0) as p_tok, COALESCE(SUM(completion_tokens),0) as c_tok, COALESCE(SUM(total_tokens),0) as t_tok
         FROM ai_usage_logs WHERE created_at >= ?`,
        [sinceTs],
      ) || {};
      return {
        requests: Number(row.reqs) || 0,
        promptTokens: Number(row.p_tok) || 0,
        completionTokens: Number(row.c_tok) || 0,
        totalTokens: Number(row.t_tok) || 0,
      };
    };

    const nextHourResetAt = hourStart + 3600_000;
    const nextDayResetAt = dayStart + 86400_000;
    const nextWeekResetAt = weekStart + 7 * 86400_000;
    const nextMonthResetAt = new Date(now.getFullYear(), now.getMonth() + 1, 1).getTime();

    return {
      hour: { ...queryWindow(hourStart), resetAt: nextHourResetAt },
      today: { ...queryWindow(dayStart), resetAt: nextDayResetAt },
      week: { ...queryWindow(weekStart), resetAt: nextWeekResetAt },
      month: { ...queryWindow(monthStart), resetAt: nextMonthResetAt },
    };
  }

  private enforceQuotaBeforeCall(origin: AiRequestOrigin, assistant?: AIAssistant): void {
    if (origin?.feature === 'test') return;
    const quota = this.getUsageQuotaConfig();

    // Per-assistant token cap triggers automatic failover to the next backup assistant when exceeded
    if (assistant && quota.perAssistantDailyTokenLimit > 0) {
      const usedByAssistant = this.getAssistantTodayTokens(assistant.id);
      if (usedByAssistant >= quota.perAssistantDailyTokenLimit) {
        const err: any = new Error(tr('Model "{{v1}}" đã đạt hạn mức token/ngày ({{v2}}/{{v3}})', {
          v1: assistant.name,
          v2: usedByAssistant.toLocaleString(),
          v3: quota.perAssistantDailyTokenLimit.toLocaleString(),
        }));
        err.code = 'ASSISTANT_QUOTA_EXCEEDED';
        throw err;
      }
    }

    if (!quota.blockWhenExceeded) return;
    if (
      quota.hourlyTokenLimit <= 0 &&
      quota.dailyTokenLimit <= 0 &&
      quota.weeklyTokenLimit <= 0 &&
      quota.monthlyTokenLimit <= 0 &&
      quota.dailyRequestLimit <= 0
    ) return;

    const summary = this.getWindowUsageSummary();
    if (quota.hourlyTokenLimit > 0 && summary.hour.totalTokens >= quota.hourlyTokenLimit) {
      const err: any = new Error(tr('Đã đạt hạn mức token AI trong giờ ({{v1}}/{{v2}}). Có thể điều chỉnh tại Zago AI Hub → Token & Hạn mức.', {
        v1: summary.hour.totalTokens.toLocaleString(),
        v2: quota.hourlyTokenLimit.toLocaleString(),
      }));
      err.code = 'AI_QUOTA_EXCEEDED';
      throw err;
    }
    if (quota.dailyTokenLimit > 0 && summary.today.totalTokens >= quota.dailyTokenLimit) {
      const err: any = new Error(tr('Đã đạt hạn mức token AI trong ngày ({{v1}}/{{v2}}). Có thể điều chỉnh tại Zago AI Hub → Token & Hạn mức.', {
        v1: summary.today.totalTokens.toLocaleString(),
        v2: quota.dailyTokenLimit.toLocaleString(),
      }));
      err.code = 'AI_QUOTA_EXCEEDED';
      throw err;
    }
    if (quota.weeklyTokenLimit > 0 && summary.week.totalTokens >= quota.weeklyTokenLimit) {
      const err: any = new Error(tr('Đã đạt hạn mức token AI trong tuần ({{v1}}/{{v2}}). Có thể điều chỉnh tại Zago AI Hub → Token & Hạn mức.', {
        v1: summary.week.totalTokens.toLocaleString(),
        v2: quota.weeklyTokenLimit.toLocaleString(),
      }));
      err.code = 'AI_QUOTA_EXCEEDED';
      throw err;
    }
    if (quota.monthlyTokenLimit > 0 && summary.month.totalTokens >= quota.monthlyTokenLimit) {
      const err: any = new Error(tr('Đã đạt hạn mức token AI trong tháng ({{v1}}/{{v2}}). Có thể điều chỉnh tại Zago AI Hub → Token & Hạn mức.', {
        v1: summary.month.totalTokens.toLocaleString(),
        v2: quota.monthlyTokenLimit.toLocaleString(),
      }));
      err.code = 'AI_QUOTA_EXCEEDED';
      throw err;
    }
    if (quota.dailyRequestLimit > 0 && summary.today.requests >= quota.dailyRequestLimit) {
      const err: any = new Error(tr('Đã đạt giới hạn lượt gọi AI trong ngày ({{v1}}/{{v2}}). Có thể điều chỉnh tại Zago AI Hub → Token & Hạn mức.', {
        v1: summary.today.requests.toLocaleString(),
        v2: quota.dailyRequestLimit.toLocaleString(),
      }));
      err.code = 'AI_QUOTA_EXCEEDED';
      throw err;
    }
  }

  public getFailoverStatus() {
    const quota = this.getUsageQuotaConfig();
    const assistants = this.listAssistants().filter((a) => a.enabled && !String(a.platform || '').startsWith('web_'));
    const ordered = assistants.map((a) => {
      const cd = this.isAssistantInCooldown(a.id);
      return {
        id: a.id,
        name: a.name,
        platform: a.platform,
        model: a.model,
        isDefault: a.isDefault,
        fallbackAssistantId: a.fallbackAssistantId,
        todayTokens: this.getAssistantTodayTokens(a.id),
        inCooldown: Boolean(cd),
        cooldownUntil: cd?.until || 0,
        cooldownReason: cd?.reason || '',
      };
    });
    return {
      autoFailoverOnQuota: quota.autoFailoverOnQuota,
      perAssistantDailyTokenLimit: quota.perAssistantDailyTokenLimit,
      assistants: ordered,
      recentFailovers: this.failoverHistory.slice(0, 15),
    };
  }

  /** Ensure primary + backup AI chain + auto-learn are configured across all modules in Zago Care. */
  public autoConfigureSystemAI(): {
    success: boolean;
    primaryName?: string;
    backupCount: number;
    linkedFallback: boolean;
    message: string;
  } {
    const quota = this.getUsageQuotaConfig();
    if (!quota.autoFailoverOnQuota) {
      this.saveUsageQuotaConfig({ autoFailoverOnQuota: true });
    }

    // Auto-discover any already-logged-in official local CLI (Codex / Claude / Gemini) so users
    // never get stuck on a Cloudflare-challenged Web AI session.
    try {
      const cliStatuses = AICliService.getInstance().listCliStatuses();
      const existingAll = this.listAssistants();
      for (const st of cliStatuses) {
        if (!st.installed || !st.loggedIn) continue;
        const already = existingAll.find((a) => a.platform === st.platformId);
        if (!already) {
          this.saveAssistant({
            name: st.label,
            platform: st.platformId as any,
            model: st.defaultModel || 'auto',
            apiKey: 'cli-local',
            enabled: true,
            isDefault: existingAll.every((a) => String(a.platform || '').startsWith('web_')),
            maxTokens: 2048,
            temperature: 0.7,
          });
        }
      }
    } catch {}

    const enabled = this.listAssistants().filter((a) => a.enabled);
    if (enabled.length === 0) {
      return {
        success: false,
        backupCount: 0,
        linkedFallback: false,
        message: tr('Chưa có tài khoản AI hoặc API Model nào. Hãy kết nối ít nhất 1 AI để kích hoạt toàn hệ thống.'),
      };
    }

    let primary = enabled.find((a) => a.isDefault) || enabled[0];
    // Prefer pure-HTTPS Codex CLI over Gemini CLI (which can spawn failing outdated subprocesses)
    const codexCandidate = enabled.find((a) => a.platform === 'cli_codex');
    if (primary.platform === 'cli_gemini' && codexCandidate) {
      primary = codexCandidate;
    }
    let linkedFallback = false;
    if (!primary.isDefault) {
      this.saveAssistant({ ...primary, isDefault: true });
      primary = { ...primary, isDefault: true };
    }
    const backups = enabled.filter((a) => a.id !== primary.id);
    if (backups.length > 0 && !primary.fallbackAssistantId) {
      const apiBackup = backups.find((b) => !String(b.platform || '').startsWith('web_')) || backups[0];
      DatabaseService.getInstance().run(
        `UPDATE ai_assistants SET fallback_assistant_id = ?, updated_at = ? WHERE id = ?`,
        [apiBackup.id, Date.now(), primary.id],
      );
      linkedFallback = true;
    }

    try {
      const AILearningService = require('./AILearningService').default;
      const { whenStartupSettled } = require('../../utils/startup/startupSettle');
      AILearningService.getInstance().setAutoLearnEnabled(true);
      whenStartupSettled(() => {
        const t = setTimeout(() => {
          void AILearningService.getInstance().runSilentTrainingCycle(false);
        }, 12_000);
        (t as any)?.unref?.();
      });
    } catch {}

    this.clearAssistantCooldowns();
    return {
      success: true,
      primaryName: `${primary.name} (${primary.model || primary.platform})`,
      backupCount: backups.length,
      linkedFallback,
      message: backups.length > 0
        ? tr('Đã đồng bộ AI toàn hệ thống: Chính "{{v1}}" + {{v2}} model backup sẵn sàng chuyển đổi tự động.', { v1: primary.name, v2: backups.length })
        : tr('Đã kích hoạt AI "{{v1}}" cho toàn hệ thống. Bạn có thể thêm 1 model nữa để tự động backup khi hết token.', { v1: primary.name }),
    };
  }

  private logUsage(
    assistantId: string, assistantName: string, platform: string, model: string,
    promptText: string, responseText: string,
    promptTokens: number, completionTokens: number, totalTokens: number,
    origin?: AiRequestOrigin,
  ): void {
    const db = DatabaseService.getInstance();
    const resolvedTotal = totalTokens > 0 ? totalTokens : (promptTokens + completionTokens);
    const channel = (origin?.channel || origin?.accountId)
      ? (origin?.channel === 'system' ? 'system' : db.normalizeAIChannel(origin?.channel, origin?.accountId))
      : 'system';
    const accountId = origin?.accountId || '';
    const feature = origin?.feature || 'chat';
    db.run(
      `INSERT INTO ai_usage_logs (assistant_id, assistant_name, platform, model, prompt_text, response_text, prompt_tokens, completion_tokens, total_tokens, channel, account_id, feature, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [assistantId, assistantName, platform, model, promptText, responseText, promptTokens, completionTokens, resolvedTotal, channel, accountId, feature, Date.now()]
    );
    EventBroadcaster.emit('ai:usageUpdated', {
      assistantId,
      channel,
      feature,
      totalTokens: resolvedTotal,
    });
  }

  public getUsageDashboard(opts?: { days?: number; channel?: string }): {
    quota: AIUsageQuotaConfig;
    hour: { requests: number; promptTokens: number; completionTokens: number; totalTokens: number; resetAt: number };
    today: { requests: number; promptTokens: number; completionTokens: number; totalTokens: number; resetAt: number };
    week: { requests: number; promptTokens: number; completionTokens: number; totalTokens: number; resetAt: number };
    month: { requests: number; promptTokens: number; completionTokens: number; totalTokens: number; resetAt: number };
    remaining: {
      hourly: { used: number; limit: number; remaining: number | null; percent: number; resetAt: number };
      daily: { used: number; limit: number; remaining: number | null; percent: number; resetAt: number };
      weekly: { used: number; limit: number; remaining: number | null; percent: number; resetAt: number };
      monthly: { used: number; limit: number; remaining: number | null; percent: number; resetAt: number };
      dailyRequests: { used: number; limit: number; remaining: number | null; percent: number; resetAt: number };
    };
    byChannel: Array<{ channel: string; request_count: number; total_prompt_tokens: number; total_completion_tokens: number; total_tokens: number }>;
    byAssistant: Array<{ assistant_id: string; assistant_name: string; platform: string; model: string; request_count: number; total_prompt_tokens: number; total_completion_tokens: number; total_tokens: number }>;
    byFeature: Array<{ feature: string; request_count: number; total_tokens: number }>;
    dailySeries: Array<{ day: string; request_count: number; total_tokens: number }>;
    recentLogs: any[];
    failover: ReturnType<AIAssistantService['getFailoverStatus']>;
  } {
    const db = DatabaseService.getInstance();
    const daysBack = opts?.days || 30;
    const since = Date.now() - daysBack * 86400000;
    const quota = this.getUsageQuotaConfig();
    const { hour, today, week, month } = this.getWindowUsageSummary();
    const calcRem = (used: number, limit: number, resetAt: number) => ({
      used,
      limit,
      remaining: limit > 0 ? Math.max(0, limit - used) : null,
      percent: limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0,
      resetAt,
    });
    const remaining = {
      hourly: calcRem(hour.totalTokens, quota.hourlyTokenLimit, hour.resetAt),
      daily: calcRem(today.totalTokens, quota.dailyTokenLimit, today.resetAt),
      weekly: calcRem(week.totalTokens, quota.weeklyTokenLimit, week.resetAt),
      monthly: calcRem(month.totalTokens, quota.monthlyTokenLimit, month.resetAt),
      dailyRequests: calcRem(today.requests, quota.dailyRequestLimit, today.resetAt),
    };

    const chFilter = opts?.channel && opts.channel !== 'all'
      ? (opts.channel === 'system' ? 'system' : db.normalizeAIChannel(opts.channel))
      : null;
    const chClause = chFilter ? ` AND COALESCE(NULLIF(channel, ''), 'system') = ?` : '';
    const baseParams: any[] = chFilter ? [since, chFilter] : [since];

    const byChannel = db.query<any>(
      `SELECT COALESCE(NULLIF(channel, ''), 'system') as channel,
              COUNT(*) as request_count,
              COALESCE(SUM(prompt_tokens),0) as total_prompt_tokens,
              COALESCE(SUM(completion_tokens),0) as total_completion_tokens,
              COALESCE(SUM(total_tokens),0) as total_tokens
       FROM ai_usage_logs
       WHERE created_at >= ?
       GROUP BY COALESCE(NULLIF(channel, ''), 'system')
       ORDER BY total_tokens DESC`,
      [since],
    );

    const byAssistant = db.query<any>(
      `SELECT assistant_id, assistant_name, platform, model,
              COUNT(*) as request_count,
              COALESCE(SUM(prompt_tokens),0) as total_prompt_tokens,
              COALESCE(SUM(completion_tokens),0) as total_completion_tokens,
              COALESCE(SUM(total_tokens),0) as total_tokens
       FROM ai_usage_logs
       WHERE created_at >= ?${chClause}
       GROUP BY assistant_id, model
       ORDER BY total_tokens DESC`,
      baseParams,
    );

    const byFeature = db.query<any>(
      `SELECT COALESCE(NULLIF(feature, ''), 'chat') as feature,
              COUNT(*) as request_count,
              COALESCE(SUM(total_tokens),0) as total_tokens
       FROM ai_usage_logs
       WHERE created_at >= ?${chClause}
       GROUP BY COALESCE(NULLIF(feature, ''), 'chat')
       ORDER BY total_tokens DESC`,
      baseParams,
    );

    const dailySeries = db.query<any>(
      `SELECT date(created_at / 1000, 'unixepoch', 'localtime') as day,
              COUNT(*) as request_count,
              COALESCE(SUM(total_tokens),0) as total_tokens
       FROM ai_usage_logs
       WHERE created_at >= ?${chClause}
       GROUP BY day
       ORDER BY day DESC
       LIMIT 30`,
      baseParams,
    );

    const recentLogs = db.query<any>(
      `SELECT id, assistant_id, assistant_name, platform, model,
              prompt_tokens, completion_tokens, total_tokens,
              COALESCE(NULLIF(channel, ''), 'system') as channel,
              account_id,
              COALESCE(NULLIF(feature, ''), 'chat') as feature,
              created_at
       FROM ai_usage_logs
       WHERE created_at >= ?${chClause}
       ORDER BY created_at DESC
       LIMIT 40`,
      baseParams,
    );

    return {
      quota,
      hour,
      today,
      week,
      month,
      remaining,
      byChannel,
      byAssistant,
      byFeature,
      dailySeries,
      recentLogs,
      failover: this.getFailoverStatus(),
    };
  }

  /**
   * Get usage logs with optional filters
   */
  public getUsageLogs(opts?: { assistantId?: string; dateFrom?: number; dateTo?: number; limit?: number }): any[] {
    const db = DatabaseService.getInstance();
    let sql = 'SELECT * FROM ai_usage_logs WHERE 1=1';
    const params: any[] = [];
    if (opts?.assistantId) { sql += ' AND assistant_id = ?'; params.push(opts.assistantId); }
    if (opts?.dateFrom) { sql += ' AND created_at >= ?'; params.push(opts.dateFrom); }
    if (opts?.dateTo) { sql += ' AND created_at <= ?'; params.push(opts.dateTo); }
    sql += ' ORDER BY created_at DESC';
    if (opts?.limit) { sql += ' LIMIT ?'; params.push(opts.limit); }
    return db.query(sql, params);
  }

  /**
   * Get aggregated usage stats grouped by day
   */
  public getUsageStats(opts?: { assistantId?: string; days?: number }): any[] {
    const db = DatabaseService.getInstance();
    const daysBack = opts?.days || 30;
    const since = Date.now() - daysBack * 86400000;
    let sql = `
      SELECT
        date(created_at / 1000, 'unixepoch', 'localtime') as day,
        assistant_name,
        assistant_id,
        platform,
        model,
        COUNT(*) as request_count,
        SUM(prompt_tokens) as total_prompt_tokens,
        SUM(completion_tokens) as total_completion_tokens,
        SUM(total_tokens) as total_tokens
      FROM ai_usage_logs
      WHERE created_at >= ?
    `;
    const params: any[] = [since];
    if (opts?.assistantId) { sql += ' AND assistant_id = ?'; params.push(opts.assistantId); }
    sql += ' GROUP BY day, assistant_id ORDER BY day DESC, request_count DESC';
    return db.query(sql, params);
  }

  // ─── Per-account assistant assignment ─────────────────────────────────

  /**
   * Get assistant assigned for a specific account+role, falling back to global default
   */
  public getAssistantForAccount(zaloId: string, role: 'suggestion' | 'panel'): AIAssistant | null {
    const db = DatabaseService.getInstance();
    const rows = db.query(`SELECT assistant_id FROM ai_account_assistants WHERE zalo_id = ? AND role = ?`, [zaloId, role]);
    if (rows.length > 0) {
      const assistant = this.getAssistant((rows[0] as any).assistant_id);
      if (assistant && assistant.enabled) return assistant;
    }
    // Fallback to global default
    return this.getDefaultAssistant();
  }

  /**
   * Set assistant for a specific account+role
   */
  public setAccountAssistant(zaloId: string, role: 'suggestion' | 'panel', assistantId: string | null): void {
    const db = DatabaseService.getInstance();
    if (!assistantId) {
      db.run(`DELETE FROM ai_account_assistants WHERE zalo_id = ? AND role = ?`, [zaloId, role]);
    } else {
      db.run(`INSERT INTO ai_account_assistants (zalo_id, role, assistant_id) VALUES (?, ?, ?)
              ON CONFLICT(zalo_id, role) DO UPDATE SET assistant_id = excluded.assistant_id`,
        [zaloId, role, assistantId]);
    }
  }

  /**
   * Get all account assistant assignments
   */
  public getAccountAssistants(zaloId: string): { suggestion: string | null; panel: string | null } {
    const db = DatabaseService.getInstance();
    const rows = db.query(`SELECT role, assistant_id FROM ai_account_assistants WHERE zalo_id = ?`, [zaloId]);
    const result: { suggestion: string | null; panel: string | null } = { suggestion: null, panel: null };
    for (const row of rows as any[]) {
      if (row.role === 'suggestion') result.suggestion = row.assistant_id;
      if (row.role === 'panel') result.panel = row.assistant_id;
    }
    return result;
  }

  /**
   * 1-Click AI Long Conversation Summarizer & Order Extractor (Zalo / Telegram / Facebook E2EE & Fanpage):
   * Reads up to 120 recent messages, produces 3-5 concise bullets AND extracts customer/order fields
   * (name, phone, address, products, quantity, totalAmount, nextAction). Works even if AI is offline via local extractor.
   */
  public async summarizeAndExtractOrder(params: {
    zaloId: string;
    threadId: string;
    channel?: string;
    limit?: number;
  }): Promise<{
    success: boolean;
    usedAi: boolean;
    messageCount: number;
    summaryBullets: string[];
    order: {
      customerName: string;
      phone: string;
      address: string;
      products: string;
      quantity: string;
      totalAmount: string;
      note: string;
      intent: string;
    };
  }> {
    const db = DatabaseService.getInstance();
    const limit = Math.min(150, Math.max(20, Number(params.limit) || 100));
    const resolvedCh = db.normalizeAIChannel(params.channel, params.zaloId);
    let rows = db.query<{ is_sent: number; content: string; timestamp: number }>(
      `SELECT is_sent, content, timestamp FROM messages
       WHERE owner_zalo_id = ? AND thread_id = ?
       ORDER BY timestamp DESC, msg_id DESC LIMIT ?`,
      [params.zaloId, String(params.threadId), limit],
    );
    if ((!rows || rows.length === 0) && resolvedCh === 'facebook') {
      try {
        rows = db.query<{ is_sent: number; content: string; timestamp: number }>(
          `SELECT is_self AS is_sent, body AS content, timestamp FROM fb_messages
           WHERE (account_id = ? OR account_id IN (SELECT id FROM fb_accounts WHERE facebook_id = ?))
             AND thread_id = ?
           ORDER BY timestamp DESC LIMIT ?`,
          [params.zaloId, params.zaloId, String(params.threadId), limit],
        );
      } catch {}
    }
    const contact = db.queryOne<any>(
      `SELECT display_name, alias, phone FROM contacts WHERE owner_zalo_id=? AND contact_id=? LIMIT 1`,
      [params.zaloId, String(params.threadId)],
    );

    const chronological = [...(rows || [])]
      .reverse()
      .map((r) => {
        let text = String(r.content || '').trim();
        if (text.startsWith('{')) {
          try {
            const j = JSON.parse(text);
            text = String(j.title || j.msg || j.description || j.content || '').trim();
          } catch {}
        }
        return { is_sent: Number(r.is_sent) || 0, text };
      })
      .filter((r) => r.text.length > 0);

    const fullText = chronological.map((m) => m.text).join('\n');
    const phoneMatch = fullText.match(/(?:\+?84|0)(?:3|5|7|8|9)[\s.\-]?\d{3}[\s.\-]?\d{3}[\s.\-]?\d{2}\b/);
    const detectedPhone = (phoneMatch ? phoneMatch[0].replace(/\D/g, '') : '') || String(contact?.phone || '');
    const addrMatch = fullText.match(/(?:địa chỉ|dc|đ\/c|ship về|giao về|giao tới|số\s+\d+\s+đường|phường|quận|tp\.?|tỉnh)[^\n]{5,120}/i);
    const priceMatch = fullText.match(/(\d{1,3}(?:[.,]\d{3})+|\d+\s?(?:k|tr|triệu|nghìn|vnd|đ))/i);
    const customerName = String(contact?.alias || contact?.display_name || params.threadId);

    const fallbackOrder = {
      customerName,
      phone: detectedPhone,
      address: addrMatch ? addrMatch[0].trim() : '',
      products: '',
      quantity: '',
      totalAmount: priceMatch ? priceMatch[0].trim() : '',
      note: chronological.slice(-2).map((m) => m.text).join(' | ').slice(0, 220),
      intent: /(chốt|đặt|mua|chuyển khoản|giao|ship|stk)/i.test(fullText) ? 'Sẵn sàng chốt đơn' : 'Đang tìm hiểu tư vấn',
    };

    const fallbackBullets: string[] = [];
    if (chronological.length === 0) {
      fallbackBullets.push('Chưa có tin nhắn văn bản trong hội thoại này.');
    } else {
      const custMsgs = chronological.filter((m) => m.is_sent === 0);
      const staffMsgs = chronological.filter((m) => m.is_sent === 1);
      fallbackBullets.push(`Tổng cộng ${chronological.length} tin nhắn gần nhất (${custMsgs.length} khách gửi · ${staffMsgs.length} nhân sự phản hồi).`);
      if (custMsgs.length > 0) fallbackBullets.push(`Nhu cầu gần nhất của khách: "${custMsgs[custMsgs.length - 1].text.slice(0, 140)}"`);
      if (staffMsgs.length > 0) fallbackBullets.push(`Phản hồi gần nhất của shop: "${staffMsgs[staffMsgs.length - 1].text.slice(0, 140)}"`);
      if (detectedPhone) fallbackBullets.push(`SĐT phát hiện trong hội thoại: ${detectedPhone}`);
    }

    if (chronological.length >= 2) {
      try {
        const transcript = chronological
          .slice(-60)
          .map((m) => `${m.is_sent ? 'Shop' : 'Khách'}: ${m.text.slice(0, 260)}`)
          .join('\n');
        const prompt =
          `Hãy tóm tắt ngắn gọn đoạn hội thoại CSKH/bán hàng sau thành 3-5 gạch đầu dòng và trích xuất thông tin đơn hàng (nếu có).\n` +
          `CHỈ trả về JSON hợp lệ theo mẫu:\n` +
          `{"summaryBullets":["..."],"order":{"customerName":"...","phone":"...","address":"...","products":"...","quantity":"...","totalAmount":"...","note":"...","intent":"..."}}\n\n` +
          transcript;
        const assistant = this.getDefaultAssistant() || this.listAssistants().find((a) => a.enabled);
        if (assistant?.enabled) {
          const aiRes = await this.chat(
            assistant.id,
            [{ role: 'user', content: prompt }],
            false,
            900,
            { channel: resolvedCh, accountId: params.zaloId, feature: 'summarize_order' },
          );
          const raw = String(aiRes?.result || '').trim();
          const jsonMatch = raw.match(/\{[\s\S]*\}/);
          if (jsonMatch) {
            const parsed = JSON.parse(jsonMatch[0]);
            const bullets = Array.isArray(parsed.summaryBullets) && parsed.summaryBullets.length > 0
              ? parsed.summaryBullets.map((b: any) => String(b)).slice(0, 6)
              : fallbackBullets;
            const o = parsed.order || {};
            return {
              success: true,
              usedAi: true,
              messageCount: chronological.length,
              summaryBullets: bullets,
              order: {
                customerName: String(o.customerName || fallbackOrder.customerName),
                phone: String(o.phone || fallbackOrder.phone),
                address: String(o.address || fallbackOrder.address),
                products: String(o.products || fallbackOrder.products),
                quantity: String(o.quantity || fallbackOrder.quantity),
                totalAmount: String(o.totalAmount || fallbackOrder.totalAmount),
                note: String(o.note || fallbackOrder.note),
                intent: String(o.intent || fallbackOrder.intent),
              },
            };
          }
        }
      } catch {}
    }

    return {
      success: true,
      usedAi: false,
      messageCount: chronological.length,
      summaryBullets: fallbackBullets,
      order: fallbackOrder,
    };
  }

  // ─── Row mapper ─────────────────────────────────────────────────────────

  private rowToAssistant(row: any): AIAssistant {
    const model = normalizeAIModel(row.platform || 'openai', row.model);
    // Persist a known retired ID as soon as the assistant is loaded. This is
    // intentionally limited to catalog aliases; custom proxy model IDs remain
    // untouched by normalizeAIModel.
    if (model && model !== row.model && row.id) {
      try {
        DatabaseService.getInstance().run(
          'UPDATE ai_assistants SET model = ?, updated_at = ? WHERE id = ?',
          [model, Date.now(), row.id],
        );
      } catch {}
    }
    return {
      id: row.id,
      name: row.name,
      platform: row.platform as AIPlatform,
      apiKey: decryptApiKey(row.api_key_encrypted),
      model,
      systemPrompt: row.system_prompt || '',
      baseUrl: row.base_url || null,
      posIntegrationId: row.pos_integration_id || null,
      pinnedProductsJson: row.pinned_products_json || '[]',
      maxTokens: row.max_tokens || 1000,
      temperature: row.temperature ?? 0.7,
      contextMessageCount: row.context_message_count || 30,
      enabled: row.enabled === 1,
      isDefault: row.is_default === 1,
      fallbackAssistantId: row.fallback_assistant_id || null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}

export default AIAssistantService;
