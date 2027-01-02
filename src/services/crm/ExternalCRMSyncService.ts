/**
 * ExternalCRMSyncService.ts
 * Unified bidirectional customer sync engine for BOTH:
 *  - SaleMate CRM (`salemate`)
 *  - GoTek CRM (`gotek_crm`)
 *
 * Features:
 *  - Per-provider endpoint, API key, workspace ID, conflict policy (`local_wins` | `remote_wins` | `newest_wins`)
 *  - Configurable field mapping (`name`, `phone`, `stage`, `tier`, `dealValue`, `notes`, `tags`)
 *  - Deduplication via `crm_sync_links` (local UID/phone ↔ external customer ID)
 *  - Persistent sync history (`crm_sync_logs`) & retry queue (`crm_sync_retry_queue`)
 *  - Built-in `dryRun` & `mockMode` so teams/tests can verify mappings and diffs safely with ZERO production sync!
 */
import * as crypto from 'crypto';
import DatabaseService from '../database/DatabaseService';
import Logger from '../../utils/Logger';

export type ExternalCRMProvider = 'salemate' | 'gotek_crm';
export type SyncDirection = 'push' | 'pull' | 'both';
export type ConflictPolicy = 'newest_wins' | 'local_wins' | 'remote_wins';

export interface ExternalCRMFieldMap {
  name: string;
  phone: string;
  stage: string;
  tier: string;
  dealValue: string;
  notes: string;
  tags: string;
}

export interface ExternalCRMConfig {
  provider: ExternalCRMProvider;
  label: string;
  enabled: boolean;
  mockMode: boolean;
  endpointUrl: string;
  apiKey: string;
  workspaceId: string;
  conflictPolicy: ConflictPolicy;
  fieldMap: ExternalCRMFieldMap;
  lastSyncedAt: number;
}

export interface ExternalCRMRecord {
  externalId: string;
  name: string;
  phone: string;
  stage?: string;
  tier?: string;
  dealValue?: number;
  notes?: string;
  tags?: string[];
  updatedAt: number;
}

export interface SyncRunResult {
  success: boolean;
  provider: ExternalCRMProvider;
  direction: SyncDirection;
  dryRun: boolean;
  mockMode: boolean;
  created: number;
  updated: number;
  skipped: number;
  failed: number;
  latencyMs: number;
  summary: string;
  diffPreview: Array<{ action: 'create' | 'update' | 'skip'; direction: 'push' | 'pull'; name: string; phone: string; externalId?: string }>;
  error?: string;
}

export type ExternalCRMTransport = (req: {
  provider: ExternalCRMProvider;
  config: ExternalCRMConfig;
  action: 'ping' | 'push' | 'pull';
  records?: any[];
}) => Promise<{ ok: boolean; records?: ExternalCRMRecord[]; ackIds?: Record<string, string>; error?: string }>;

const CONFIG_KEY_PREFIX = 'crm_external_sync_cfg_v1_';

const DEFAULT_FIELD_MAPS: Record<ExternalCRMProvider, ExternalCRMFieldMap> = {
  salemate: {
    name: 'full_name',
    phone: 'phone_number',
    stage: 'pipeline_stage',
    tier: 'lead_temperature',
    dealValue: 'expected_value',
    notes: 'note',
    tags: 'labels',
  },
  gotek_crm: {
    name: 'display_name',
    phone: 'phone',
    stage: 'stage',
    tier: 'tier',
    dealValue: 'deal_value',
    notes: 'notes',
    tags: 'tags',
  },
};

function defaultConfig(provider: ExternalCRMProvider): ExternalCRMConfig {
  return {
    provider,
    label: provider === 'salemate' ? 'SaleMate CRM' : 'GoTek CRM',
    enabled: false,
    mockMode: true, // Safe default: never hits production until explicitly disabled & configured
    endpointUrl: '', // No guessed URLs: user must configure exact CRM endpoint before live sync
    apiKey: '',
    workspaceId: '',
    conflictPolicy: 'newest_wins',
    fieldMap: { ...DEFAULT_FIELD_MAPS[provider] },
    lastSyncedAt: 0,
  };
}

function normPhone(p?: string | null): string {
  const digits = String(p || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('84') && digits.length >= 11) return '0' + digits.slice(2);
  return digits;
}

function hashPayload(obj: any): string {
  return crypto.createHash('sha1').update(JSON.stringify(obj)).digest('hex').slice(0, 12);
}

class ExternalCRMSyncService {
  private static instance: ExternalCRMSyncService;
  private customTransport: ExternalCRMTransport | null = null;

  public static getInstance(): ExternalCRMSyncService {
    if (!ExternalCRMSyncService.instance) {
      ExternalCRMSyncService.instance = new ExternalCRMSyncService();
    }
    return ExternalCRMSyncService.instance;
  }

  /** Used in offline automated tests to simulate SaleMate/GoTek API responses. */
  public setTransport(transport: ExternalCRMTransport | null): void {
    this.customTransport = transport;
  }

  public getConfig(provider: ExternalCRMProvider): ExternalCRMConfig {
    const base = defaultConfig(provider);
    try {
      const raw = DatabaseService.getInstance().getSetting(`${CONFIG_KEY_PREFIX}${provider}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          ...base,
          ...parsed,
          provider,
          label: base.label,
          fieldMap: { ...base.fieldMap, ...(parsed?.fieldMap || {}) },
        };
      }
    } catch {}
    return base;
  }

  public getConfigs(): Record<ExternalCRMProvider, ExternalCRMConfig> {
    return {
      salemate: this.getConfig('salemate'),
      gotek_crm: this.getConfig('gotek_crm'),
    };
  }

  public saveConfig(provider: ExternalCRMProvider, patch: Partial<ExternalCRMConfig>): ExternalCRMConfig {
    const cur = this.getConfig(provider);
    const merged: ExternalCRMConfig = {
      ...cur,
      ...patch,
      provider,
      label: cur.label,
      fieldMap: { ...cur.fieldMap, ...(patch.fieldMap || {}) },
    };
    const db = DatabaseService.getInstance();
    db.setSetting(`${CONFIG_KEY_PREFIX}${provider}`, JSON.stringify(merged));
    db.save();
    return merged;
  }

  /** Validate explicit config required before any non-mock HTTP sync. */
  public validateLiveConfig(cfg: ExternalCRMConfig, opts?: { requireEnabled?: boolean }): string | null {
    if (cfg.mockMode) return null;
    const rawUrl = String(cfg.endpointUrl || '').trim();
    if (!rawUrl) {
      return `Chưa cấu hình Endpoint URL cho ${cfg.label}. Hãy nhập URL API thật hoặc bật chế độ Mock.`;
    }
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return `Endpoint URL của ${cfg.label} không hợp lệ. Cần định dạng http:// hoặc https://.`;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return `Endpoint URL của ${cfg.label} phải dùng giao thức http:// hoặc https://.`;
    }
    if (!String(cfg.apiKey || '').trim()) {
      return `Chưa cấu hình API Key / Token cho ${cfg.label}. Hãy nhập API Key trước khi tắt chế độ Mock.`;
    }
    if (opts?.requireEnabled && !cfg.enabled) {
      return `Chưa bật "Kích hoạt đồng bộ thật" cho ${cfg.label}. Hãy bật xác nhận trước khi đồng bộ.`;
    }
    return null;
  }

  private mapRemoteToCanonical(raw: any, cfg: ExternalCRMConfig): ExternalCRMRecord | null {
    if (!raw || typeof raw !== 'object') return null;
    const fm = cfg.fieldMap;
    const externalId = String(raw.externalId ?? raw.external_id ?? raw.id ?? '').trim();
    if (!externalId) return null;
    const name = String(raw.name ?? raw[fm.name] ?? raw.display_name ?? raw.full_name ?? externalId).trim();
    const phone = String(raw.phone ?? raw[fm.phone] ?? raw.phone_number ?? '').trim();
    const stageRaw = raw.stage ?? raw[fm.stage] ?? raw.pipeline_stage;
    const tierRaw = raw.tier ?? raw[fm.tier] ?? raw.lead_temperature;
    const dealRaw = raw.dealValue ?? raw.deal_value ?? raw[fm.dealValue] ?? raw.expected_value;
    const notesRaw = raw.notes ?? raw[fm.notes] ?? raw.note;
    const tagsRaw = raw.tags ?? raw[fm.tags] ?? raw.labels;
    const updatedRaw = raw.updatedAt ?? raw.updated_at;
    return {
      externalId,
      name,
      phone,
      stage: stageRaw ? String(stageRaw) : undefined,
      tier: tierRaw ? String(tierRaw) : undefined,
      dealValue: dealRaw !== undefined ? Number(dealRaw) || 0 : undefined,
      notes: notesRaw !== undefined ? String(notesRaw) : undefined,
      tags: Array.isArray(tagsRaw) ? tagsRaw.map((t) => String(t)) : undefined,
      updatedAt: Number(updatedRaw) || Date.now(),
    };
  }

  private mapLocalToRemote(lead: any, cfg: ExternalCRMConfig): Record<string, any> {
    const fm = cfg.fieldMap;
    let tags: string[] = [];
    try { tags = Array.isArray(lead.tags) ? lead.tags : JSON.parse(lead.tags_json || '[]'); } catch {}
    return {
      external_local_key: `${lead.owner_zalo_id}:${lead.contact_id}`,
      [fm.name]: lead.display_name || lead.contact_id,
      [fm.phone]: normPhone(lead.phone),
      [fm.stage]: lead.stage || 'new',
      [fm.tier]: lead.tier || 'cold',
      [fm.dealValue]: Number(lead.deal_value) || 0,
      [fm.notes]: lead.notes || lead.intent_summary || '',
      [fm.tags]: tags,
      updated_at: Number(lead.updated_at) || Date.now(),
    };
  }

  private async callRemote(req: {
    provider: ExternalCRMProvider;
    config: ExternalCRMConfig;
    action: 'ping' | 'push' | 'pull';
    records?: any[];
  }): Promise<{ ok: boolean; records?: ExternalCRMRecord[]; ackIds?: Record<string, string>; error?: string }> {
    if (this.customTransport) {
      return this.customTransport(req);
    }
    if (req.config.mockMode) {
      if (req.action === 'ping') {
        return { ok: true };
      }
      if (req.action === 'push') {
        const ackIds: Record<string, string> = {};
        for (const r of req.records || []) {
          const key = String(r.external_local_key || '');
          ackIds[key] = `${req.provider}_mock_${hashPayload(key)}`;
        }
        return { ok: true, ackIds };
      }
      return {
        ok: true,
        records: [
          {
            externalId: `${req.provider}_demo_001`,
            name: `Khách Demo ${req.config.label}`,
            phone: '0909123456',
            stage: 'consulting',
            tier: 'warm',
            dealValue: 5000000,
            notes: `Bản ghi giả lập từ ${req.config.label} (chế độ Mock an toàn)`,
            tags: ['demo', req.provider],
            updatedAt: Date.now(),
          },
        ],
      };
    }

    const cfgErr = this.validateLiveConfig(req.config, { requireEnabled: false });
    if (cfgErr) {
      return { ok: false, error: cfgErr };
    }
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    headers['Authorization'] = `Bearer ${req.config.apiKey.trim()}`;
    if (req.config.workspaceId) headers['X-Workspace-Id'] = req.config.workspaceId;

    try {
      const base = req.config.endpointUrl.trim().replace(/\/$/, '');
      const url = req.action === 'ping' ? `${base}/ping` : base;
      const resp = await fetch(url, {
        method: req.action === 'push' ? 'POST' : 'GET',
        headers,
        body: req.action === 'push' ? JSON.stringify({ records: req.records || [] }) : undefined,
        signal: AbortSignal.timeout(15_000),
      });
      if (!resp.ok) {
        return { ok: false, error: `HTTP ${resp.status} từ ${req.config.label}` };
      }
      const data: any = await resp.json().catch(() => ({}));
      const rawList = Array.isArray(data?.records) ? data.records : Array.isArray(data?.data) ? data.data : [];
      const records = rawList
        .map((item: any) => this.mapRemoteToCanonical(item, req.config))
        .filter((item: ExternalCRMRecord | null): item is ExternalCRMRecord => Boolean(item));
      return {
        ok: true,
        records,
        ackIds: data?.ackIds && typeof data.ackIds === 'object' ? data.ackIds : undefined,
      };
    } catch (err: any) {
      return { ok: false, error: err?.message || String(err) };
    }
  }

  public async testConnection(provider: ExternalCRMProvider): Promise<{ success: boolean; mockMode: boolean; latencyMs: number; message: string }> {
    const start = Date.now();
    const cfg = this.getConfig(provider);
    const res = await this.callRemote({ provider, config: cfg, action: 'ping' });
    const latencyMs = Date.now() - start;
    return {
      success: res.ok,
      mockMode: cfg.mockMode,
      latencyMs,
      message: res.ok
        ? cfg.mockMode
          ? `Kết nối giả lập (Mock) tới ${cfg.label} thành công (${latencyMs}ms)`
          : `Kết nối tới ${cfg.label} thành công (${latencyMs}ms)`
        : res.error || `Không kết nối được ${cfg.label}`,
    };
  }

  public async runSync(params: {
    provider: ExternalCRMProvider;
    direction?: SyncDirection;
    dryRun?: boolean;
    limit?: number;
  }): Promise<SyncRunResult> {
    const start = Date.now();
    const provider = params.provider;
    const direction: SyncDirection = params.direction || 'both';
    const dryRun = Boolean(params.dryRun);
    const cfg = this.getConfig(provider);
    const db = DatabaseService.getInstance();
    const limit = Math.max(1, Math.min(200, Number(params.limit) || 50));

    if (!this.customTransport && !cfg.mockMode) {
      const cfgErr = this.validateLiveConfig(cfg, { requireEnabled: !dryRun });
      if (cfgErr) {
        return {
          success: false,
          provider,
          direction,
          dryRun,
          mockMode: false,
          created: 0,
          updated: 0,
          skipped: 0,
          failed: 0,
          latencyMs: Date.now() - start,
          summary: `${cfg.label}: bị chặn do thiếu cấu hình`,
          diffPreview: [],
          error: cfgErr,
        };
      }
    }

    let created = 0;
    let updated = 0;
    let skipped = 0;
    let failed = 0;
    let error = '';
    const diffPreview: SyncRunResult['diffPreview'] = [];

    try {
      // PUSH local leads → external CRM
      if (direction === 'push' || direction === 'both') {
        const localLeads = (db as any).query(
          `SELECT * FROM crm_lead_scores ORDER BY updated_at DESC LIMIT ?`,
          [limit],
        ) as any[];

        const toSend: any[] = [];
        const metaByKey = new Map<string, { lead: any; hash: string; existingLink: any; normP: string }>();

        for (const lead of localLeads || []) {
          const normP = normPhone(lead.phone);
          const link = (db as any).queryOne(
            `SELECT * FROM crm_sync_links WHERE provider = ? AND local_contact_id = ? AND owner_zalo_id = ? LIMIT 1`,
            [provider, String(lead.contact_id), String(lead.owner_zalo_id)],
          );
          const mapped = this.mapLocalToRemote(lead, cfg);
          const hash = hashPayload(mapped);
          if (link && link.last_local_hash === hash) {
            skipped++;
            if (diffPreview.length < 25) {
              diffPreview.push({ action: 'skip', direction: 'push', name: lead.display_name || lead.contact_id, phone: normP, externalId: link.external_id });
            }
            continue;
          }
          toSend.push(mapped);
          metaByKey.set(String(mapped.external_local_key), { lead, hash, existingLink: link, normP });
          if (diffPreview.length < 25) {
            diffPreview.push({
              action: link ? 'update' : 'create',
              direction: 'push',
              name: lead.display_name || lead.contact_id,
              phone: normP,
              externalId: link?.external_id,
            });
          }
        }

        if (toSend.length > 0 && !dryRun) {
          const pushRes = await this.callRemote({ provider, config: cfg, action: 'push', records: toSend });
          if (!pushRes.ok) {
            failed += toSend.length;
            error = pushRes.error || 'Push thất bại';
            db.run(
              `INSERT INTO crm_sync_retry_queue (provider, direction, payload_json, attempts, next_retry_at, last_error, status, created_at)
               VALUES (?, 'push', ?, 1, ?, ?, 'pending', ?)`,
              [provider, JSON.stringify({ records: toSend }), Date.now() + 5 * 60_000, error, Date.now()],
            );
          } else {
            const now = Date.now();
            for (const [key, meta] of metaByKey.entries()) {
              const extId = pushRes.ackIds?.[key] || meta.existingLink?.external_id || `${provider}_${hashPayload(key)}`;
              if (meta.existingLink) updated++;
              else created++;
              const pushOwnerId = String(meta.lead.owner_zalo_id);
              const pushContactId = String(meta.lead.contact_id);
              const byLocal = db.queryOne<{ id: number }>(
                `SELECT id FROM crm_sync_links WHERE provider = ? AND owner_zalo_id = ? AND local_contact_id = ?`,
                [provider, pushOwnerId, pushContactId],
              );
              const byExt = db.queryOne<{ id: number }>(
                `SELECT id FROM crm_sync_links WHERE provider = ? AND external_id = ?`,
                [provider, extId],
              );
              if (byLocal && byExt && byLocal.id !== byExt.id) {
                db.run(`DELETE FROM crm_sync_links WHERE id = ?`, [byExt.id]);
              }
              const targetId = byLocal?.id ?? byExt?.id;
              if (targetId) {
                db.run(
                  `UPDATE crm_sync_links
                   SET owner_zalo_id = ?, local_contact_id = ?, normalized_phone = ?, external_id = ?,
                       last_direction = 'push', last_local_hash = ?, last_synced_at = ?
                   WHERE id = ?`,
                  [pushOwnerId, pushContactId, meta.normP, extId, meta.hash, now, targetId],
                );
              } else {
                db.run(
                  `INSERT INTO crm_sync_links (provider, owner_zalo_id, local_contact_id, normalized_phone, external_id, last_direction, last_local_hash, last_remote_hash, last_synced_at)
                   VALUES (?, ?, ?, ?, ?, 'push', ?, '', ?)`,
                  [provider, pushOwnerId, pushContactId, meta.normP, extId, meta.hash, now],
                );
              }
            }
          }
        } else if (toSend.length > 0 && dryRun) {
          for (const meta of metaByKey.values()) {
            if (meta.existingLink) updated++;
            else created++;
          }
        }
      }

      // PULL remote CRM → local leads
      if (direction === 'pull' || direction === 'both') {
        const pullRes = await this.callRemote({ provider, config: cfg, action: 'pull' });
        if (!pullRes.ok) {
          failed++;
          error = error ? `${error}; ${pullRes.error}` : (pullRes.error || 'Pull thất bại');
        } else {
          const now = Date.now();
          for (const r of pullRes.records || []) {
            const extId = String(r.externalId || '').trim();
            if (!extId) continue;
            const p = normPhone(r.phone);
            const rHash = hashPayload(r);
            const link = (db as any).queryOne(
              `SELECT * FROM crm_sync_links WHERE provider = ? AND (external_id = ? OR (normalized_phone != '' AND normalized_phone = ?)) LIMIT 1`,
              [provider, extId, p],
            );
            if (link && link.last_remote_hash === rHash) {
              skipped++;
              if (diffPreview.length < 25) {
                diffPreview.push({ action: 'skip', direction: 'pull', name: r.name, phone: p, externalId: extId });
              }
              continue;
            }
            if (diffPreview.length < 25) {
              diffPreview.push({ action: link ? 'update' : 'create', direction: 'pull', name: r.name, phone: p, externalId: extId });
            }
            if (link) updated++;
            else created++;
            if (!dryRun) {
              const ownerId = String(link?.owner_zalo_id || 'external_crm');
              const contactId = String(link?.local_contact_id || `${provider}:${extId}`);
              const tier = (r.tier === 'hot' || r.tier === 'warm' || r.tier === 'cold') ? r.tier : 'warm';
              const stage = (['new', 'consulting', 'quoted', 'negotiating', 'won', 'lost'].includes(String(r.stage))) ? String(r.stage) : 'consulting';
              db.run(
                `INSERT INTO crm_lead_scores (
                  owner_zalo_id, contact_id, channel, display_name, phone, avatar, tier, score, stage, deal_value,
                  tags_json, intent_summary, source, notes, created_at, updated_at
                ) VALUES (?, ?, 'zalo', ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(owner_zalo_id, contact_id) DO UPDATE SET
                  display_name = CASE WHEN ? = 'local_wins' THEN crm_lead_scores.display_name ELSE excluded.display_name END,
                  phone = CASE WHEN excluded.phone != '' THEN excluded.phone ELSE crm_lead_scores.phone END,
                  deal_value = CASE WHEN excluded.deal_value > 0 AND ? != 'local_wins' THEN excluded.deal_value ELSE crm_lead_scores.deal_value END,
                  notes = CASE WHEN excluded.notes != '' AND ? != 'local_wins' THEN excluded.notes ELSE crm_lead_scores.notes END,
                  updated_at = excluded.updated_at`,
                [
                  ownerId, contactId, r.name || extId, p, tier, tier === 'hot' ? 80 : tier === 'warm' ? 50 : 20,
                  stage, Number(r.dealValue) || 0, JSON.stringify(r.tags || []), r.notes || `Đồng bộ từ ${cfg.label}`,
                  provider, r.notes || '', now, Number(r.updatedAt) || now,
                  cfg.conflictPolicy, cfg.conflictPolicy, cfg.conflictPolicy,
                ],
              );
              const byLocal = db.queryOne<{ id: number }>(
                `SELECT id FROM crm_sync_links WHERE provider = ? AND owner_zalo_id = ? AND local_contact_id = ?`,
                [provider, ownerId, contactId],
              );
              const byExt = db.queryOne<{ id: number }>(
                `SELECT id FROM crm_sync_links WHERE provider = ? AND external_id = ?`,
                [provider, extId],
              );
              if (byLocal && byExt && byLocal.id !== byExt.id) {
                db.run(`DELETE FROM crm_sync_links WHERE id = ?`, [byExt.id]);
              }
              const targetId = byLocal?.id ?? byExt?.id;
              if (targetId) {
                db.run(
                  `UPDATE crm_sync_links
                   SET owner_zalo_id = ?, local_contact_id = ?, normalized_phone = ?, external_id = ?,
                       last_direction = 'pull', last_remote_hash = ?, last_synced_at = ?
                   WHERE id = ?`,
                  [ownerId, contactId, p, extId, rHash, now, targetId],
                );
              } else {
                db.run(
                  `INSERT INTO crm_sync_links (provider, owner_zalo_id, local_contact_id, normalized_phone, external_id, last_direction, last_local_hash, last_remote_hash, last_synced_at)
                   VALUES (?, ?, ?, ?, ?, 'pull', '', ?, ?)`,
                  [provider, ownerId, contactId, p, extId, rHash, now],
                );
              }
            }
          }
        }
      }

      if (!dryRun) {
        this.saveConfig(provider, { lastSyncedAt: Date.now() });
      }
    } catch (err: any) {
      failed++;
      error = err?.message || String(err);
      Logger.warn(`[ExternalCRMSync] ${provider} error: ${error}`);
    }

    const latencyMs = Date.now() - start;
    const status = failed > 0 && created === 0 && updated === 0 ? 'failed' : failed > 0 ? 'partial' : 'ok';
    const summary = `${dryRun ? '[Xem trước] ' : ''}${cfg.mockMode ? '[Mock] ' : ''}${cfg.label} (${direction}): +${created} mới, ~${updated} cập nhật, ${skipped} bỏ qua, ${failed} lỗi`;

    db.run(
      `INSERT INTO crm_sync_logs (provider, direction, dry_run, status, created_count, updated_count, skipped_count, failed_count, latency_ms, summary, error, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [provider, direction, dryRun ? 1 : 0, status, created, updated, skipped, failed, latencyMs, summary, error, Date.now()],
    );
    db.save();

    return {
      success: failed === 0,
      provider,
      direction,
      dryRun,
      mockMode: cfg.mockMode,
      created,
      updated,
      skipped,
      failed,
      latencyMs,
      summary,
      diffPreview,
      error: error || undefined,
    };
  }

  public listLogs(provider?: ExternalCRMProvider, limit = 30): any[] {
    const db = DatabaseService.getInstance();
    if (provider) {
      return (db as any).query(`SELECT * FROM crm_sync_logs WHERE provider = ? ORDER BY created_at DESC LIMIT ?`, [provider, limit]) || [];
    }
    return (db as any).query(`SELECT * FROM crm_sync_logs ORDER BY created_at DESC LIMIT ?`, [limit]) || [];
  }

  public listRetries(provider?: ExternalCRMProvider): any[] {
    const db = DatabaseService.getInstance();
    if (provider) {
      return (db as any).query(`SELECT * FROM crm_sync_retry_queue WHERE provider = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 50`, [provider]) || [];
    }
    return (db as any).query(`SELECT * FROM crm_sync_retry_queue WHERE status = 'pending' ORDER BY created_at DESC LIMIT 50`) || [];
  }

  public async retryPending(provider: ExternalCRMProvider): Promise<{ retried: number; succeeded: number; failed: number }> {
    const db = DatabaseService.getInstance();
    const cfg = this.getConfig(provider);
    const items = this.listRetries(provider);
    let succeeded = 0;
    let failed = 0;
    for (const item of items) {
      let payload: any = {};
      try { payload = JSON.parse(item.payload_json || '{}'); } catch {}
      const res = await this.callRemote({ provider, config: cfg, action: 'push', records: payload.records || [] });
      if (res.ok) {
        db.run(`UPDATE crm_sync_retry_queue SET status = 'done' WHERE id = ?`, [item.id]);
        succeeded++;
      } else {
        const attempts = Number(item.attempts || 0) + 1;
        db.run(
          `UPDATE crm_sync_retry_queue SET attempts = ?, last_error = ?, next_retry_at = ?, status = ? WHERE id = ?`,
          [attempts, res.error || 'Retry failed', Date.now() + Math.min(60, attempts * 5) * 60_000, attempts >= 5 ? 'dead' : 'pending', item.id],
        );
        failed++;
      }
    }
    db.save();
    return { retried: items.length, succeeded, failed };
  }
}

export default ExternalCRMSyncService;
