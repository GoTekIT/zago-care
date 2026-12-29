import express from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Zalo } from 'zca-js';

const app = express();
app.use(express.json({ limit: '5mb' }));

const PORT = Number(process.env.PORT || 3100);
const SECRET_KEY = process.env.ZAGO_API_SECRET || 'fb7457b7a39bdc9e742f08b657a8059a5e6a8fda6e32bfe0bfecf37eadf519eb';
const LARK_WEBHOOK_URL = process.env.LARK_WEBHOOK_URL || 'https://open.larksuite.com/open-apis/bot/v2/hook/9dfd9c8d-6625-4f04-90f4-d96503556a72';
const DATA_DIR = path.resolve(process.env.DATA_DIR || './data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const TRACKING_FILE = path.join(DATA_DIR, 'tracking.json');
const SHARED_GROUPS_FILE = path.join(DATA_DIR, 'shared-groups.json');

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

// 3. POST /api/scan/group — Scan Zalo group members (never stores cookies)
app.post('/api/scan/group', async (req, res) => {
  try {
    const apiKey = req.headers['x-api-key'];
    if (apiKey !== SECRET_KEY) return res.status(401).json({ success: false, error: 'Unauthorized' });

    const body = typeof req.body?.body === 'string' ? decryptBody(req.body.body) : req.body;
    const { cookie, imei, groupId, userAgent } = body || {};
    if (!cookie || !imei || !groupId) {
      return res.status(400).json({ success: false, groupId: groupId || '', totalMembers: 0, members: [], error: 'Missing cookie, imei or groupId' });
    }

    let parsedCookie = cookie;
    if (typeof cookie === 'string') {
      try { parsedCookie = JSON.parse(cookie); } catch {}
    }

    const zalo = new Zalo({ selfListen: false, logging: false });
    const api = await zalo.login({
      cookie: parsedCookie,
      imei: String(imei),
      userAgent: userAgent || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36',
    });

    const groupInfo = await api.getGroupInfo(String(groupId));
    const gMap = groupInfo?.gridInfoMap || {};
    const g = gMap[String(groupId)] || Object.values(gMap)[0];
    if (!g) {
      return res.status(404).json({ success: false, groupId: String(groupId), totalMembers: 0, members: [], error: 'Không tìm thấy nhóm Zalo' });
    }

    const rawIds = Array.isArray(g.memberIds) && g.memberIds.length > 0
      ? g.memberIds.map(String)
      : (Array.isArray(g.memVerList) ? g.memVerList.map((v) => String(v).split('_')[0]) : []);
    const uniqueIds = Array.from(new Set(rawIds.filter(Boolean)));

    const members = [];
    for (let i = 0; i < uniqueIds.length; i += 50) {
      const batch = uniqueIds.slice(i, i + 50);
      const info = await api.getGroupMembersInfo(batch);
      const profiles = info?.profiles || {};
      for (const uid of batch) {
        const p = profiles[uid] || {};
        members.push({
          userId: uid,
          displayName: String(p.displayName || p.zaloName || uid),
          zaloName: String(p.zaloName || p.displayName || ''),
          avatar: String(p.avatar || ''),
          accountStatus: Number(p.accountStatus || 0),
          type: Number(p.type || 0),
          lastUpdateTime: Number(p.lastUpdateTime || 0),
          globalId: String(p.globalId || ''),
          id: uid,
        });
      }
    }

    res.json({ success: true, groupId: String(groupId), totalMembers: members.length, members });
  } catch (err) {
    res.status(500).json({
      success: false,
      groupId: String(req.body?.groupId || ''),
      totalMembers: 0,
      members: [],
      error: err?.message || 'Scan group failed',
    });
  }
});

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

app.listen(PORT, () => {
  console.log(`[GoTek Zago Backend] Listening on http://127.0.0.1:${PORT}`);
});
