/**
 * AITranscriptionService.ts (ZAGO15 #13)
 * Speech-to-Text for voice messages across Zalo, Facebook & Telegram.
 * - Uses existing OpenAI (`whisper-1` / `gpt-4o-mini-transcribe`) or Gemini audio `inlineData` API keys.
 * - Caches transcripts in SQLite `message_transcriptions`.
 * - Supports injectable mock transport for safe offline automated tests.
 */
import * as fs from 'fs';
import * as path from 'path';
import DatabaseService from '../database/DatabaseService';
import AIAssistantService from './AIAssistantService';
import Logger from '../../utils/Logger';

export interface TranscriptRecord {
  owner_zalo_id: string;
  msg_id: string;
  thread_id: string;
  transcript: string;
  language: string;
  provider: string;
  model: string;
  duration_sec: number;
  created_at: number;
}

export type TranscriptionTransport = (params: {
  audioPath: string;
  audioBytes: Buffer;
  mimeType: string;
  language: string;
}) => Promise<{ transcript: string; provider: string; model: string; durationSec?: number }>;

function guessAudioMime(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.mp3') return 'audio/mpeg';
  if (ext === '.wav') return 'audio/wav';
  if (ext === '.m4a' || ext === '.aac') return 'audio/mp4';
  if (ext === '.ogg' || ext === '.opus') return 'audio/ogg';
  if (ext === '.webm') return 'audio/webm';
  return 'audio/mp4';
}

class AITranscriptionService {
  private static instance: AITranscriptionService;
  private customTransport: TranscriptionTransport | null = null;

  public static getInstance(): AITranscriptionService {
    if (!AITranscriptionService.instance) {
      AITranscriptionService.instance = new AITranscriptionService();
    }
    return AITranscriptionService.instance;
  }

  public setTransport(transport: TranscriptionTransport | null): void {
    this.customTransport = transport;
  }

  public getTranscript(ownerZaloId: string, msgId: string): TranscriptRecord | null {
    const db = DatabaseService.getInstance();
    return db.queryOne<TranscriptRecord>(
      `SELECT * FROM message_transcriptions WHERE owner_zalo_id = ? AND msg_id = ? LIMIT 1`,
      [ownerZaloId, String(msgId)],
    ) || null;
  }

  public async transcribeAudio(params: {
    ownerZaloId: string;
    msgId: string;
    threadId?: string;
    audioPath: string;
    language?: string;
    force?: boolean;
  }): Promise<{ success: boolean; cached?: boolean; record?: TranscriptRecord; error?: string }> {
    const db = DatabaseService.getInstance();
    const lang = params.language || 'vi';

    if (!params.force) {
      const existing = this.getTranscript(params.ownerZaloId, params.msgId);
      if (existing) return { success: true, cached: true, record: existing };
    }

    const cleanPath = String(params.audioPath || '')
      .replace(/^local-media:\/\//, '')
      .replace(/^file:\/\//, '');
    const decodedPath = (() => { try { return decodeURIComponent(cleanPath); } catch { return cleanPath; } })();
    const finalPath = fs.existsSync(decodedPath) ? decodedPath : cleanPath;

    if (!finalPath || !fs.existsSync(finalPath)) {
      return { success: false, error: 'Không tìm thấy tệp ghi âm trên máy để chuyển văn bản' };
    }

    const stat = fs.statSync(finalPath);
    if (stat.size === 0) return { success: false, error: 'Tệp ghi âm rỗng' };
    if (stat.size > 25 * 1024 * 1024) return { success: false, error: 'Tệp ghi âm vượt giới hạn 25 MB' };

    const audioBytes = fs.readFileSync(finalPath);
    const mimeType = guessAudioMime(finalPath);

    let transcript = '';
    let provider = '';
    let model = '';
    let durationSec = 0;

    try {
      if (this.customTransport) {
        const res = await this.customTransport({ audioPath: finalPath, audioBytes, mimeType, language: lang });
        transcript = res.transcript;
        provider = res.provider;
        model = res.model;
        durationSec = Number(res.durationSec) || 0;
      } else {
        const aiSvc = AIAssistantService.getInstance();
        const assistants = ((aiSvc as any).listAssistants?.() || []).filter((a: any) => a.enabled && a.api_key && !String(a.platform || '').startsWith('web_') && !String(a.platform || '').startsWith('cli_'));
        const openai = assistants.find((a: any) => String(a.platform).toLowerCase() === 'openai');
        const gemini = assistants.find((a: any) => String(a.platform).toLowerCase() === 'gemini');

        if (openai) {
          provider = 'openai';
          model = 'whisper-1';
          const form = new FormData();
          form.append('file', new Blob([new Uint8Array(audioBytes)], { type: mimeType }), path.basename(finalPath));
          form.append('model', model);
          if (lang && lang !== 'auto') form.append('language', lang);
          const baseUrl = String(openai.base_url || 'https://api.openai.com/v1').replace(/\/$/, '');
          const resp = await fetch(`${baseUrl}/audio/transcriptions`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${openai.api_key}` },
            body: form,
            signal: AbortSignal.timeout(45_000),
          });
          if (!resp.ok) {
            throw new Error(`OpenAI Whisper HTTP ${resp.status}`);
          }
          const json: any = await resp.json();
          transcript = String(json?.text || '').trim();
        } else if (gemini) {
          provider = 'gemini';
          model = gemini.model || 'gemini-2.0-flash';
          const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(gemini.api_key)}`;
          const resp = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{
                parts: [
                  { text: `Chuyển toàn bộ đoạn thoại sau thành văn bản tiếng ${lang === 'vi' ? 'Việt' : lang} chính xác, chỉ trả về nội dung văn bản.` },
                  { inlineData: { mimeType, data: audioBytes.toString('base64') } },
                ],
              }],
            }),
            signal: AbortSignal.timeout(45_000),
          });
          if (!resp.ok) {
            throw new Error(`Gemini Audio HTTP ${resp.status}`);
          }
          const json: any = await resp.json();
          transcript = String(json?.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
        } else {
          return {
            success: false,
            error: 'Chưa cấu hình OpenAI API Key hoặc Google Gemini API Key trong AI Hub để chuyển thoại thành văn bản.',
          };
        }
      }

      if (!transcript) {
        return { success: false, error: 'AI không nhận diện được lời nói trong đoạn ghi âm này' };
      }

      const now = Date.now();
      db.run(
        `INSERT INTO message_transcriptions (owner_zalo_id, msg_id, thread_id, transcript, language, provider, model, duration_sec, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(owner_zalo_id, msg_id) DO UPDATE SET
           transcript = excluded.transcript,
           language = excluded.language,
           provider = excluded.provider,
           model = excluded.model,
           duration_sec = excluded.duration_sec,
           created_at = excluded.created_at`,
        [params.ownerZaloId, String(params.msgId), String(params.threadId || ''), transcript, lang, provider, model, durationSec, now],
      );
      db.save();

      const record = this.getTranscript(params.ownerZaloId, params.msgId)!;
      return { success: true, cached: false, record };
    } catch (err: any) {
      Logger.warn(`[AITranscription] error: ${err?.message || err}`);
      return { success: false, error: err?.message || String(err) };
    }
  }
}

export default AITranscriptionService;
