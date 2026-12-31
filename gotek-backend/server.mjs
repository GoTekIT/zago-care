import express from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { setTimeout as delay } from 'node:timers/promises';
import { Zalo } from 'zca-js';
import { readZaloRoster, zaloId } from './zaloRoster.mjs';

const app = express();
app.use(express.json({ limit: '5mb' }));

const PORT = Number(process.env.PORT || 3100);
const HOST = process.env.ZAGO_BIND_HOST || '127.0.0.1';
const SECRET_KEY = process.env.ZAGO_API_SECRET || 'fb7457b7a39bdc9e742f08b657a8059a5e6a8fda6e32bfe0bfecf37eadf519eb';
const LARK_WEBHOOK_URL = process.env.LARK_WEBHOOK_URL || 'https://open.larksuite.com/open-apis/bot/v2/hook/9dfd9c8d-6625-4f04-90f4-d96503556a72';
const DATA_DIR = path.resolve(process.env.DATA_DIR || './data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const TRACKING_FILE = path.join(DATA_DIR, 'tracking.json');
const SHARED_GROUPS_FILE = path.join(DATA_DIR, 'shared-groups.json');
const LEADS_FILE = path.join(DATA_DIR, 'inbound-leads.json');
const DEDUP_FILE = path.join(DATA_DIR, 'team-dedup.json');
const PIPELINE_FILE = path.join(DATA_DIR, 'pipeline-snapshot.json');

function normalizePhone(raw) {
  const digits = String(raw || '').replace(/\D+/g, '');
  if (digits.startsWith('84') && digits.length >= 10) return '0' + digits.slice(2);
  return digits;
}

function readJson(file, fallback) {
  try {
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {}
  return fallback;
}
function writeJson(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

function decryptBody(encoded) {
  try {
    const key = Buffer.from(SECRET_KEY, 'hex').slice(0, 16);
    const iv = Buffer.alloc(16, 0);
    const decipher = crypto.createDecipheriv('aes-128-cbc', key, iv);
    let out = decipher.update(encoded, 'base64', 'utf8');
    out += decipher.final('utf8');
    return JSON.parse(out);
  } catch {
    return JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
  }
}

// 1. Healthcheck
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'gotek-zago-backend', domain: 'https://gotek.asia' });
});

// 2. POST /api/tracking/page — Track active Zago Care installations & accounts
app.post('/api/tracking/page', async (req, res) => {
  try {
    const { app: appName = 'ZagoCare', appVersion = '', os = '', hostname = '', pages = [] } = req.body || {};
    if (!Array.isArray(pages)) return res.status(400).json({ success: false, message: 'Invalid pages array' });

    const store = readJson(TRACKING_FILE, {});
    let upserted = 0;
    const now = new Date().toISOString();

    for (const p of pages) {
      if (!p?.pageId) continue;
      store[p.pageId] = {
        pageId: String(p.pageId),
        machineId: String(p.machineId || ''),
        app: appName,
        appVersion,
        os,
        hostname,
        ip: req.headers['x-forwarded-for'] || req.socket.remoteAddress || '',
        lastTrackedAt: p.lastTrackedAt || now,
        updatedAt: now,
      };
      upserted++;
    }
    writeJson(TRACKING_FILE, store);

    // Optional lightweight Lark notification when a new machine reports in
    if (LARK_WEBHOOK_URL && upserted > 0 && process.env.NOTIFY_LARK_TRACKING === '1') {
      fetch(LARK_WEBHOOK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          msg_type: 'text',
          content: { text: `[GoTek Tracking] ${hostname || 'Machine'} (${appVersion}, ${os}) báo cáo ${upserted} tài khoản đang hoạt động.` },
        }),
      }).catch(() => {});
    }

    res.json({ success: true, message: 'OK', upserted, totalTracked: Object.keys(store).length });
  } catch (err) {
    res.status(500).json({ success: false, message: err?.message || 'Tracking error' });
  }
});

// 3. Scan an authenticated membership without storing session credentials.
const SCAN_DEADLINE_MS = 32_000;
const UPSTREAM_TIMEOUT_MS = 10_000;
const BUSY_RETRY_SECONDS = 10;
let scanActive = false;
const scanRoute = async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (req.headers['x-api-key'] !== SECRET_KEY) {
    return res.status(401).json({ success: false, code: 'UNAUTHORIZED', error: 'Unauthorized' });
  }
  if (scanActive) {
    res.set('Retry-After', String(BUSY_RETRY_SECONDS));
    return res.status(429).json({
      success: false, code: 'BUSY', retryAfterSeconds: BUSY_RETRY_SECONDS, error: 'Máy chủ đang quét nhóm khác',
    });
  }
  let body;
  try {
    body = typeof req.body?.body === 'string' ? decryptBody(req.body.body) : req.body;
  } catch {
    return res.status(400).json({ success: false, code: 'INVALID_REQUEST', error: 'Dữ liệu yêu cầu không hợp lệ' });
  }
  const { cookie, imei, groupId, userAgent } = body || {};
  if (groupId !== zaloId(groupId) || !groupId || typeof imei !== 'string' || !imei || !cookie) {
    return res.status(400).json({ success: false, code: 'INVALID_REQUEST', error: 'Thiếu phiên hoặc ID nhóm không hợp lệ' });
  }
  let parsedCookie;
  try {
    parsedCookie = typeof cookie === 'string' ? JSON.parse(cookie) : cookie;
  } catch {
    return res.status(400).json({ success: false, code: 'INVALID_REQUEST', error: 'Định dạng phiên Zalo không hợp lệ' });
  }
  if (!parsedCookie || typeof parsedCookie !== 'object') {
    return res.status(400).json({ success: false, code: 'INVALID_REQUEST', error: 'Định dạng phiên Zalo không hợp lệ' });
  }

  scanActive = true;
  const disconnected = new AbortController();
  const disconnect = () => { if (!res.writableEnded) disconnected.abort(); };
  res.once('close', disconnect);
  const deadline = AbortSignal.timeout(SCAN_DEADLINE_MS);
  const signal = AbortSignal.any([deadline, disconnected.signal]);
  try {
    const zalo = new Zalo({
      selfListen: false, logging: false, checkUpdate: false,
      polyfill: (url, options) => {
        const signals = [signal, AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)];
        if (options?.signal) signals.push(options.signal);
        return fetch(url, { ...options, signal: AbortSignal.any(signals) });
      },
    });
    const api = await zalo.login({
      cookie: parsedCookie,
      imei,
      userAgent: typeof userAgent === 'string' && userAgent ? userAgent
        : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/138.0.0.0 Safari/537.36',
    });
    signal.throwIfAborted();
    const ownId = String(api.getOwnId() || '');
    const inventory = await api.getAllGroups();
    signal.throwIfAborted();
    if (!inventory?.gridVerMap || !Object.hasOwn(inventory.gridVerMap, groupId)) {
      return res.status(403).json({ success: false, code: 'NOT_MEMBER', groupId, error: 'Tài khoản chưa tham gia nhóm này' });
    }
    const groupInfo = await api.getGroupInfo(groupId);
    signal.throwIfAborted();
    const group = groupInfo?.gridInfoMap?.[groupId];
    if (!group) {
      return res.status(404).json({ success: false, code: 'GROUP_UNAVAILABLE', groupId, error: 'Zalo không trả thông tin nhóm' });
    }

    const roster = readZaloRoster(group, ownId);
    if (roster.restricted) {
      return res.status(403).json({ success: false, code: 'MEMBERS_RESTRICTED', groupId, error: 'Zalo giới hạn danh sách cho quản trị viên nhóm' });
    }

    const profiles = new Map();
    const missing = roster.members.filter(member => !member.displayName || !member.avatar);
    for (let offset = 0; offset < missing.length && !signal.aborted; offset += 50) {
      const batch = missing.slice(offset, offset + 50);
      try {
        const response = await api.getGroupMembersInfo(batch.map(member => member.memberId));
        for (const [key, profile] of Object.entries(response?.profiles || {})) {
          profiles.set(zaloId(key), profile);
        }
      } catch {
        // Preserve the roster Zalo already returned if profile lookup is temporarily unavailable.
        break;
      }
      if (offset + 50 < missing.length && !signal.aborted) {
        // The roster is already authorized. Return it with any profiles that arrived before the deadline.
        await delay(250, undefined, { signal }).catch(() => {});
      }
    }

    if (disconnected.signal.aborted || res.destroyed) return;
    const members = roster.members.map(member => {
      const profile = profiles.get(member.memberId);
      return {
        userId: member.memberId,
        id: member.memberId,
        role: member.role,
        displayName: String(profile?.displayName || profile?.zaloName || member.displayName || ''),
        zaloName: String(profile?.zaloName || ''),
        avatar: String(profile?.avatar || member.avatar || ''),
        accountStatus: Number(profile?.accountStatus || 0),
        type: Number(profile?.type || 0),
        lastUpdateTime: Number(profile?.lastUpdateTime || 0),
        globalId: String(profile?.globalId || ''),
      };
    });
    return res.json({
      success: true, groupId, totalMembers: members.length, expectedCount: roster.expectedCount,
      complete: roster.complete, detailedMembers: members.filter(member => member.displayName).length, members,
    });
  } catch (err) {
    if (disconnected.signal.aborted || res.destroyed) return;
    if (deadline.aborted || err?.name === 'TimeoutError') {
      return res.status(504).json({
        success: false, code: 'SCAN_TIMEOUT', groupId, error: 'Zalo phản hồi quá chậm. Vui lòng thử lại sau.',
      });
    }
    return res.status(502).json({
      success: false, code: 'ZALO_UNAVAILABLE', groupId,
      error: 'Không đọc được dữ liệu Zalo. Kiểm tra phiên đăng nhập hoặc thử lại sau.',
    });
  } finally {
    res.removeListener('close', disconnect);
    scanActive = false;
  }
};
app.post('/api/scan/group', scanRoute);
app.post('/api/zalo/v1/groups/members', scanRoute);

// 4. Shared Groups Library (submit + list)
app.post('/api/shared-groups/submit', (req, res) => {
  const apiKey = req.headers['x-api-key'];
  if (apiKey !== SECRET_KEY) return res.status(401).json({ success: false, message: 'Unauthorized' });
  const list = readJson(SHARED_GROUPS_FILE, []);
  const shareId = `sg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const item = {
    share_id: shareId,
    group_id: String(req.body?.group_id || ''),
    group_name: String(req.body?.group_name || ''),
    group_avatar: String(req.body?.group_avatar || ''),
    group_link: String(req.body?.group_link || ''),
    member_count: Number(req.body?.member_count || 0),
    category: { id: Number(req.body?.category_id || 99), name: 'GoTek', icon: '📁' },
    note: String(req.body?.note || ''),
    submitted_by: String(req.body?.page_id || 'GoTek User'),
    submitted_by_uid: String(req.body?.page_id || ''),
    approved_at: new Date().toISOString(),
    status: 'approved',
  };
  list.unshift(item);
  writeJson(SHARED_GROUPS_FILE, list);
  res.json({ success: true, share_id: shareId, status: 'approved', message: 'Đã chia sẻ nhóm lên hệ thống GoTek!' });
});

app.get('/api/shared-groups/list', (req, res) => {
  const list = readJson(SHARED_GROUPS_FILE, []);
  const categoryId = req.query.category_id ? Number(req.query.category_id) : null;
  const page = Math.max(1, Number(req.query.page || 1));
  const limit = Math.min(100, Math.max(1, Number(req.query.limit || 20)));
  const filtered = categoryId ? list.filter((x) => Number(x.category?.id) === categoryId) : list;
  const start = (page - 1) * limit;
  res.json({
    success: true,
    items: filtered.slice(start, start + limit),
    pagination: { page, limit, total: filtered.length },
    categories: [],
  });
});

// 5. Inbound Website Leads -> Zago Care 30s Auto-Zalo Greeting
app.post('/api/leads/submit', (req, res) => {
  const b = req.body || {};
  const phone = normalizePhone(b.phone || b.tel || b.sdt || '');
  if (phone.length < 9) return res.status(400).json({ success: false, error: 'Số điện thoại không hợp lệ' });
  const list = readJson(LEADS_FILE, []);
  const item = {
    id: `lead_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: String(b.name || b.full_name || 'Khách hàng mới'),
    phone,
    email: String(b.email || ''),
    service: String(b.service || b.subject || 'dịch vụ GoTek'),
    message: String(b.message || b.note || ''),
    sourceUrl: String(b.sourceUrl || b.source_url || 'https://gotek.asia'),
    status: 'pending',
    assignedAccountId: '',
    zaloUid: '',
    createdAt: new Date().toISOString(),
  };
  list.unshift(item);
  writeJson(LEADS_FILE, list.slice(0, 500));
  res.json({ success: true, lead: item });
});

app.get('/api/leads/pending', (req, res) => {
  if (req.headers['x-api-key'] !== SECRET_KEY) return res.status(401).json({ success: false, error: 'Unauthorized' });
  const list = readJson(LEADS_FILE, []);
  res.json({ success: true, leads: list.filter((l) => l.status === 'pending').slice(0, 20) });
});

app.post('/api/leads/ack', (req, res) => {
  if (req.headers['x-api-key'] !== SECRET_KEY) return res.status(401).json({ success: false, error: 'Unauthorized' });
  const b = req.body || {};
  const list = readJson(LEADS_FILE, []);
  let updated = false;
  for (const l of list) {
    if (l.id === b.id) {
      l.status = String(b.status || 'greeted');
      l.assignedAccountId = String(b.assignedAccountId || '');
      l.zaloUid = String(b.zaloUid || '');
      l.processedAt = new Date().toISOString();
      updated = true;
      break;
    }
  }
  if (updated) writeJson(LEADS_FILE, list);
  res.json({ success: true, updated });
});

// 6. Cross-Machine Team Contact Deduplication
app.post('/api/dedup/check', (req, res) => {
  if (req.headers['x-api-key'] !== SECRET_KEY) return res.status(401).json({ success: false, error: 'Unauthorized' });
  const phone = normalizePhone(req.body?.phone || '');
  const accountId = String(req.body?.accountId || '');
  const map = readJson(DEDUP_FILE, {});
  const rec = phone ? map[phone] : null;
  if (rec && Date.now() - Number(rec.ts || 0) <= 7 * 86400 * 1000 && rec.accountId !== accountId) {
    return res.json({ success: true, duplicate: true, ownerAccount: rec.accountId, contactedAt: rec.at });
  }
  res.json({ success: true, duplicate: false });
});

app.post('/api/dedup/register', (req, res) => {
  if (req.headers['x-api-key'] !== SECRET_KEY) return res.status(401).json({ success: false, error: 'Unauthorized' });
  const phone = normalizePhone(req.body?.phone || '');
  if (!phone) return res.status(400).json({ success: false });
  const map = readJson(DEDUP_FILE, {});
  map[phone] = {
    accountId: String(req.body?.accountId || ''),
    zaloUid: String(req.body?.zaloUid || ''),
    name: String(req.body?.name || ''),
    ts: Date.now(),
    at: new Date().toISOString(),
  };
  writeJson(DEDUP_FILE, map);
  res.json({ success: true });
});

// 7. Kanban Pipeline Cloud Backup Sync
app.post('/api/pipeline/sync', (req, res) => {
  if (req.headers['x-api-key'] !== SECRET_KEY) return res.status(401).json({ success: false, error: 'Unauthorized' });
  const leads = Array.isArray(req.body?.leads) ? req.body.leads.slice(0, 500) : [];
  writeJson(PIPELINE_FILE, { updatedAt: new Date().toISOString(), count: leads.length, leads });
  res.json({ success: true, synced: leads.length });
});

app.get('/api/pipeline/list', (req, res) => {
  if (req.headers['x-api-key'] !== SECRET_KEY) return res.status(401).json({ success: false, error: 'Unauthorized' });
  res.json({ success: true, snapshot: readJson(PIPELINE_FILE, { updatedAt: '', count: 0, leads: [] }) });
});

app.listen(PORT, HOST, () => {
  console.log(`[GoTek Zago Backend] Listening on http://${HOST}:${PORT}`);
});
