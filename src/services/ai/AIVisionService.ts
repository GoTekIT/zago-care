/**
 * AIVisionService.ts (ZAGO15 #14)
 * Multimodal AI Vision & OCR for:
 *  - Order / shipping slips (`order`)
 *  - Bank transfer / VietQR receipts & invoices (`invoice`)
 *  - Product photos & price lists (`product`)
 *  - General text OCR (`ocr`)
 * Caches results in SQLite `message_vision_results`, supports injectable mock transport for offline tests,
 * and allows 1-click creation of attributed `crm_orders`.
 */
import * as fs from 'fs';
import * as path from 'path';
import DatabaseService from '../database/DatabaseService';
import AIAssistantService from './AIAssistantService';
import CampaignRevenueService from '../crm/CampaignRevenueService';
import Logger from '../../utils/Logger';

export type VisionMode = 'auto' | 'order' | 'invoice' | 'product' | 'ocr';

export interface VisionStructuredResult {
  docType: 'order' | 'invoice' | 'product' | 'ocr';
  summary: string;
  customerName?: string;
  phone?: string;
  address?: string;
  totalAmountVnd?: number;
  bankName?: string;
  transactionRef?: string;
  productName?: string;
  sku?: string;
  priceVnd?: number;
  items?: Array<{ name: string; qty?: number; priceVnd?: number }>;
  rawText: string;
}

export type VisionTransport = (params: {
  imagePath: string;
  imageBase64: string;
  mimeType: string;
  mode: VisionMode;
}) => Promise<{ data: VisionStructuredResult; provider: string; model: string }>;

function guessImageMime(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  return 'image/jpeg';
}

function buildVisionPrompt(mode: VisionMode): string {
  return (
    `Bạn là hệ thống AI Vision/OCR tiếng Việt chuyên đọc ảnh kinh doanh (chế độ: ${mode}).\n` +
    `Hãy phân tích ảnh và trả về DUY NHẤT JSON hợp lệ theo mẫu:\n` +
    `{"docType":"order|invoice|product|ocr","summary":"tóm tắt 1 câu","customerName":"","phone":"","address":"","totalAmountVnd":0,"bankName":"","transactionRef":"","productName":"","sku":"","priceVnd":0,"items":[{"name":"","qty":1,"priceVnd":0}],"rawText":"toàn bộ chữ đọc được"}\n` +
    `Chỉ điền các trường thật sự xuất hiện trong ảnh, số tiền là số nguyên VNĐ.`
  );
}

function safeParseVisionJson(raw: string, fallbackMode: VisionMode): VisionStructuredResult {
  const text = String(raw || '').trim();
  const s = text.indexOf('{');
  const e = text.lastIndexOf('}');
  if (s >= 0 && e > s) {
    try {
      const p = JSON.parse(text.slice(s, e + 1));
      return {
        docType: (['order', 'invoice', 'product', 'ocr'].includes(p.docType) ? p.docType : fallbackMode === 'auto' ? 'ocr' : fallbackMode) as any,
        summary: String(p.summary || text.slice(0, 140)),
        customerName: p.customerName ? String(p.customerName) : undefined,
        phone: p.phone ? String(p.phone) : undefined,
        address: p.address ? String(p.address) : undefined,
        totalAmountVnd: Number(p.totalAmountVnd) || undefined,
        bankName: p.bankName ? String(p.bankName) : undefined,
        transactionRef: p.transactionRef ? String(p.transactionRef) : undefined,
        productName: p.productName ? String(p.productName) : undefined,
        sku: p.sku ? String(p.sku) : undefined,
        priceVnd: Number(p.priceVnd) || undefined,
        items: Array.isArray(p.items) ? p.items : [],
        rawText: String(p.rawText || text),
      };
    } catch {}
  }
  return {
    docType: fallbackMode === 'auto' ? 'ocr' : fallbackMode,
    summary: text.slice(0, 140) || 'Đã đọc ảnh',
    rawText: text,
  };
}

class AIVisionService {
  private static instance: AIVisionService;
  private customTransport: VisionTransport | null = null;

  public static getInstance(): AIVisionService {
    if (!AIVisionService.instance) {
      AIVisionService.instance = new AIVisionService();
    }
    return AIVisionService.instance;
  }

  public setTransport(transport: VisionTransport | null): void {
    this.customTransport = transport;
  }

  public getResult(ownerZaloId: string, msgId: string, imageKey = 'default', mode: VisionMode = 'auto') {
    const db = DatabaseService.getInstance();
    const row = db.queryOne<any>(
      `SELECT * FROM message_vision_results WHERE owner_zalo_id = ? AND msg_id = ? AND image_key = ? AND mode = ? LIMIT 1`,
      [ownerZaloId, String(msgId), imageKey, mode],
    );
    if (!row) return null;
    let data: VisionStructuredResult = { docType: 'ocr', summary: row.summary || '', rawText: '' };
    try { data = JSON.parse(row.result_json || '{}'); } catch {}
    return { ...row, data };
  }

  public async analyzeImage(params: {
    ownerZaloId: string;
    msgId: string;
    imagePath: string;
    imageKey?: string;
    mode?: VisionMode;
    force?: boolean;
  }): Promise<{ success: boolean; cached?: boolean; data?: VisionStructuredResult; provider?: string; model?: string; error?: string }> {
    const db = DatabaseService.getInstance();
    const mode: VisionMode = params.mode || 'auto';
    const imageKey = params.imageKey || 'default';

    if (!params.force) {
      const cached = this.getResult(params.ownerZaloId, params.msgId, imageKey, mode);
      if (cached) return { success: true, cached: true, data: cached.data, provider: cached.provider, model: cached.model };
    }

    const cleanPath = String(params.imagePath || '').replace(/^local-media:\/\//, '').replace(/^file:\/\//, '');
    const decodedPath = (() => { try { return decodeURIComponent(cleanPath); } catch { return cleanPath; } })();
    const finalPath = fs.existsSync(decodedPath) ? decodedPath : cleanPath;
    if (!finalPath || !fs.existsSync(finalPath)) {
      return { success: false, error: 'Không tìm thấy tệp ảnh trên máy để phân tích AI Vision' };
    }

    const stat = fs.statSync(finalPath);
    if (stat.size === 0 || stat.size > 15 * 1024 * 1024) {
      return { success: false, error: 'Kích thước ảnh không hợp lệ (giới hạn 15 MB)' };
    }

    const imageBase64 = fs.readFileSync(finalPath).toString('base64');
    const mimeType = guessImageMime(finalPath);

    try {
      let parsed: VisionStructuredResult;
      let provider = '';
      let model = '';

      if (this.customTransport) {
        const res = await this.customTransport({ imagePath: finalPath, imageBase64, mimeType, mode });
        parsed = res.data;
        provider = res.provider;
        model = res.model;
      } else {
        const aiSvc = AIAssistantService.getInstance();
        const assistants = ((aiSvc as any).listAssistants?.() || []).filter((a: any) => a.enabled && a.api_key && !String(a.platform || '').startsWith('web_') && !String(a.platform || '').startsWith('cli_'));
        const gemini = assistants.find((a: any) => String(a.platform).toLowerCase() === 'gemini');
        const openai = assistants.find((a: any) => String(a.platform).toLowerCase() === 'openai' || String(a.platform).toLowerCase() === 'openrouter');
        const claude = assistants.find((a: any) => String(a.platform).toLowerCase() === 'claude');
        const prompt = buildVisionPrompt(mode);

        if (gemini) {
          provider = 'gemini';
          model = gemini.model || 'gemini-2.0-flash';
          const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(gemini.api_key)}`;
          const resp = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ contents: [{ parts: [{ text: prompt }, { inlineData: { mimeType, data: imageBase64 } }] }] }),
            signal: AbortSignal.timeout(45_000),
          });
          if (!resp.ok) throw new Error(`Gemini Vision HTTP ${resp.status}`);
          const json: any = await resp.json();
          parsed = safeParseVisionJson(String(json?.candidates?.[0]?.content?.parts?.[0]?.text || ''), mode);
        } else if (openai) {
          provider = String(openai.platform).toLowerCase();
          model = openai.model || 'gpt-4o-mini';
          const baseUrl = String(openai.base_url || (provider === 'openrouter' ? 'https://openrouter.ai/api/v1' : 'https://api.openai.com/v1')).replace(/\/$/, '');
          const resp = await fetch(`${baseUrl}/chat/completions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${openai.api_key}` },
            body: JSON.stringify({
              model,
              messages: [{
                role: 'user',
                content: [
                  { type: 'text', text: prompt },
                  { type: 'image_url', image_url: { url: `data:${mimeType};base64,${imageBase64}` } },
                ],
              }],
            }),
            signal: AbortSignal.timeout(45_000),
          });
          if (!resp.ok) throw new Error(`${provider} Vision HTTP ${resp.status}`);
          const json: any = await resp.json();
          parsed = safeParseVisionJson(String(json?.choices?.[0]?.message?.content || ''), mode);
        } else if (claude) {
          provider = 'claude';
          model = claude.model || 'claude-3-5-sonnet-20241022';
          const resp = await fetch('https://api.anthropic.com/v1/messages', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-api-key': claude.api_key,
              'anthropic-version': '2023-06-01',
            },
            body: JSON.stringify({
              model,
              max_tokens: 1024,
              messages: [{
                role: 'user',
                content: [
                  { type: 'image', source: { type: 'base64', media_type: mimeType, data: imageBase64 } },
                  { type: 'text', text: prompt },
                ],
              }],
            }),
            signal: AbortSignal.timeout(45_000),
          });
          if (!resp.ok) throw new Error(`Claude Vision HTTP ${resp.status}`);
          const json: any = await resp.json();
          parsed = safeParseVisionJson(String(json?.content?.[0]?.text || ''), mode);
        } else {
          return { success: false, error: 'Chưa cấu hình API Key Gemini / OpenAI / OpenRouter / Claude trong AI Hub để đọc ảnh AI.' };
        }
      }

      const now = Date.now();
      db.run(
        `INSERT INTO message_vision_results (owner_zalo_id, msg_id, image_key, mode, result_json, summary, provider, model, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(owner_zalo_id, msg_id, image_key, mode) DO UPDATE SET
           result_json = excluded.result_json,
           summary = excluded.summary,
           provider = excluded.provider,
           model = excluded.model,
           created_at = excluded.created_at`,
        [params.ownerZaloId, String(params.msgId), imageKey, mode, JSON.stringify(parsed), parsed.summary || '', provider, model, now],
      );
      db.save();

      return { success: true, cached: false, data: parsed, provider, model };
    } catch (err: any) {
      Logger.warn(`[AIVision] error: ${err?.message || err}`);
      return { success: false, error: err?.message || String(err) };
    }
  }

  public createOrderFromVisionResult(params: {
    ownerZaloId: string;
    contactId: string;
    data: VisionStructuredResult;
    channel?: string;
  }) {
    return CampaignRevenueService.getInstance().recordOrderAndAttribute({
      orderCode: params.data.transactionRef || undefined,
      ownerZaloId: params.ownerZaloId,
      contactId: params.contactId,
      phone: params.data.phone || '',
      customerName: params.data.customerName || '',
      channel: params.channel || 'zalo',
      amountVnd: Number(params.data.totalAmountVnd || params.data.priceVnd || 0),
      items: params.data.items || [],
      source: `ai_vision_${params.data.docType}`,
      status: params.data.docType === 'invoice' ? 'paid' : 'pending',
    });
  }
}

export default AIVisionService;
