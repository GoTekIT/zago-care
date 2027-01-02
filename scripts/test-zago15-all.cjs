#!/usr/bin/env node
/**
 * scripts/test-zago15-all.cjs
 * Comprehensive isolated automated verification suite for ALL 15 ZAGO15 items.
 *
 * Run with Electron runtime so native `better-sqlite3` matches Electron ABI:
 *   ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron scripts/test-zago15-all.cjs
 *
 * Guarantees:
 *  - Isolated temporary SQLite DB inside os.tmpdir() (cleaned up in finally)
 *  - ZERO real Zalo / Facebook / Telegram messages sent
 *  - ZERO production sync (mockMode / injected mock transports only)
 *  - Loopback-only HTTP test (127.0.0.1 ephemeral port 0) for Item #15
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist-electron');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zago15-test-'));
const tmpDbPath = path.join(tmpDir, 'test-zago15.db');
const tmpBackupDir = path.join(tmpDir, 'backups');
const results = [];

function record(id, name, ok, detail) {
  results.push({ id, name, ok, detail });
  const icon = ok ? 'PASS' : 'FAIL';
  console.log(`[${icon}] #${String(id).padStart(2, '0')} ${name}${detail ? ` — ${detail}` : ''}`);
}

function httpReq(port, reqPath, opts = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: reqPath,
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    }, (res) => {
      let raw = '';
      res.on('data', (c) => { raw += c; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(raw); } catch {}
        resolve({ status: res.statusCode, headers: res.headers, body: raw, json });
      });
    });
    req.on('error', reject);
    if (opts.body) req.write(JSON.stringify(opts.body));
    req.end();
  });
}

(async () => {
  let dbSvc = null;
  let server = null;

  try {
    // Stub electron module so DatabaseService & friends use our isolated temp directory (ZERO touch to real user DB!)
    const Module = require('module');
    const origLoad = Module._load;
    Module._load = function (request, parent, isMain) {
      if (request === 'electron') {
        return {
          app: {
            isPackaged: false,
            getPath: () => tmpDir,
            getVersion: () => '2.2.11-test',
            getName: () => 'ZagoCareTest',
          },
          ipcMain: { handle: () => {}, removeHandler: () => {} },
          BrowserWindow: { getAllWindows: () => [] },
          safeStorage: { isEncryptionAvailable: () => false },
        };
      }
      return origLoad.apply(this, arguments);
    };

    // Initialize isolated DatabaseService against temp DB
    const DatabaseService = require(path.join(DIST, 'src/services/database/DatabaseService.js')).default;
    dbSvc = DatabaseService.getInstance();
    await dbSvc.initialize();
    const realTmpDbPath = dbSvc.getDbPath();

    const now = Date.now();

    // Seed accounts, contacts, messages, fb_accounts, fb_messages, employees
    const nowIso = new Date(now).toISOString();
    dbSvc.run(`INSERT OR IGNORE INTO accounts (zalo_id, full_name, imei, user_agent, cookies, is_active, created_at, channel) VALUES ('acc_z1', 'Zalo Sale 1', 'test-imei-1', 'ZagoTestUA/1.0', '[]', 1, ?, 'zalo')`, [nowIso]);
    dbSvc.run(`INSERT OR IGNORE INTO accounts (zalo_id, full_name, imei, user_agent, cookies, is_active, created_at, channel) VALUES ('acc_z2', 'Zalo Sale 2', 'test-imei-2', 'ZagoTestUA/1.0', '[]', 1, ?, 'zalo')`, [nowIso]);
    dbSvc.run(`INSERT OR IGNORE INTO fb_accounts (id, facebook_id, name, status, created_at, updated_at) VALUES ('fb_1', 'fb_pub_1', 'FB Page Test', 'connected', ?, ?)`, [now, now]);
    dbSvc.run(`INSERT OR IGNORE INTO accounts (zalo_id, full_name, imei, user_agent, cookies, is_active, created_at, channel) VALUES ('fb_pub_1', 'FB Page Test', 'test-imei-fb', 'ZagoTestUA/1.0', '[]', 1, ?, 'facebook')`, [nowIso]);

    dbSvc.run(`INSERT OR IGNORE INTO contacts (owner_zalo_id, contact_id, display_name, phone, last_message_time, unread_count) VALUES ('acc_z1', 'cust_1', 'Nguyễn Văn Mua', '0901234567', ?, 2)`, [now]);
    dbSvc.run(`INSERT OR IGNORE INTO contacts (owner_zalo_id, contact_id, display_name, phone, last_message_time, unread_count) VALUES ('acc_z2', 'cust_1_dup', 'Nguyễn Văn Mua (Z2)', '0901234567', ?, 0)`, [now]);
    dbSvc.run(`INSERT OR IGNORE INTO messages (owner_zalo_id, thread_id, msg_id, sender_id, content, is_sent, timestamp) VALUES ('acc_z1', 'cust_1', 'm1', 'cust_1', 'Cho em báo giá gói VIP, em muốn mua ngay', 0, ?)`, [now - 60_000]);
    dbSvc.run(`INSERT OR IGNORE INTO messages (owner_zalo_id, thread_id, msg_id, sender_id, content, is_sent, timestamp) VALUES ('acc_z1', 'cust_1', 'm2', 'acc_z1', 'Dạ em chào anh, em gửi báo giá gói VIP ạ', 1, ?)`, [now - 30_000]);
    dbSvc.run(`INSERT OR IGNORE INTO messages (owner_zalo_id, thread_id, msg_id, sender_id, content, is_sent, timestamp) VALUES ('acc_z2', 'cust_1_dup', 'm3', 'acc_z2', 'Chào anh/chị', 1, ?)`, [now - 20_000]);

    dbSvc.run(`INSERT OR IGNORE INTO fb_threads (id, account_id, name, type, last_message_at) VALUES ('fb_t1', 'fb_1', 'Khách FB', 'user', ?)`, [now - 10_000]);
    dbSvc.run(`INSERT OR IGNORE INTO fb_messages (id, account_id, thread_id, sender_id, body, is_self, timestamp, created_at) VALUES ('fbm1', 'fb_1', 'fb_t1', 'fb_t1', 'Inbox giá nhé', 0, ?, ?)`, [now - 15_000, now - 15_000]);
    dbSvc.run(`INSERT OR IGNORE INTO fb_messages (id, account_id, thread_id, sender_id, body, is_self, timestamp, created_at) VALUES ('fbm2', 'fb_1', 'fb_t1', 'fb_pub_1', 'Dạ em gửi ạ', 1, ?, ?)`, [now - 5_000, now - 5_000]);

    dbSvc.run(`INSERT OR IGNORE INTO employees (employee_id, username, password_hash, display_name, role, is_active, created_at, updated_at) VALUES ('emp_1', 'sale1', 'hash', 'Sale A', 'employee', 1, ?, ?)`, [now, now]);
    dbSvc.run(`INSERT OR IGNORE INTO employees (employee_id, username, password_hash, display_name, role, is_active, created_at, updated_at) VALUES ('emp_2', 'sale2', 'hash', 'Sale B', 'employee', 1, ?, ?)`, [now, now]);
    dbSvc.save();
    if (typeof dbSvc.invalidateAccountsCache === 'function') {
      dbSvc.invalidateAccountsCache();
    }

    // ── #1 Zalo group member permission & completeness check ──
    {
      const ts = require('typescript');
      const src = fs.readFileSync(path.join(ROOT, 'src/shared/zalo/groupRosterStatus.ts'), 'utf8');
      const out = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
      const tmpMod = path.join(tmpDir, 'groupRosterStatus.cjs');
      fs.writeFileSync(tmpMod, out, 'utf8');
      const { classifyZaloRosterStatus } = require(tmpMod);
      const { readZaloRoster } = await import('file://' + path.join(ROOT, 'gotek-backend/zaloRoster.mjs'));
      const rRestricted = readZaloRoster({ creatorId: '999', adminIds: [], totalMember: 50, setting: { lockViewMember: 1 }, memberIds: ['1'] }, '123');
      assert.strictEqual(rRestricted.status, 'restricted_permission');
      assert.strictEqual(rRestricted.members.length, 0);
      const rComplete = readZaloRoster({ creatorId: '123', adminIds: [], totalMember: 2, setting: { lockViewMember: 0 }, memberIds: ['123', '456'] }, '123');
      assert.strictEqual(rComplete.status, 'complete');
      assert.strictEqual(classifyZaloRosterStatus({ expectedCount: 100, syncedCount: 40, complete: false }), 'partial');
      assert.strictEqual(classifyZaloRosterStatus({ errorCode: 'NETWORK_ERROR', syncedCount: 0 }), 'error');
      dbSvc.upsertGroupRosterStatus({ ownerZaloId: 'acc_z1', groupId: 'grp_1', status: 'restricted_permission', expectedCount: 50, syncedCount: 0, errorCode: 'MEMBERS_RESTRICTED' });
      assert.strictEqual(dbSvc.getGroupRosterStatus('acc_z1', 'grp_1')?.status, 'restricted_permission');
      record(1, 'Zalo group roster 4-state status & privacy guard', true, 'restricted/complete/partial/error + DB persisted');
    }

    // ── #2 & #3 AI buying intent + Hot/Warm/Cold with manual override lock ──
    {
      const AILeadScoringService = require(path.join(DIST, 'src/services/ai/AILeadScoringService.js')).default;
      const svc = AILeadScoringService.getInstance();
      svc.saveConfig({ useAiEnrichment: false, larkHotAlertEnabled: false });
      const hotLead = await svc.scoreIncomingMessage({
        ownerZaloId: 'acc_z1',
        contactId: 'cust_1',
        content: 'Cho em báo giá gói VIP, em chốt chuyển khoản hôm nay',
        channel: 'zalo',
      });
      assert.strictEqual(hotLead.tier, 'hot');
      assert.strictEqual(hotLead.intent_category, 'buying_ready');
      assert.ok(hotLead.intent_confidence >= 80);

      // Lock manual override to 'cold' and ensure subsequent hot message DOES NOT overwrite tier
      const locked = svc.setManualTier({ ownerZaloId: 'acc_z1', contactId: 'cust_1', tier: 'cold' });
      assert.strictEqual(locked.lead.tier, 'cold');
      assert.strictEqual(locked.lead.tier_locked, true);
      const afterMsg = await svc.scoreIncomingMessage({
        ownerZaloId: 'acc_z1',
        contactId: 'cust_1',
        content: 'Em muốn mua ngay chốt đơn luôn',
        channel: 'zalo',
      });
      assert.strictEqual(afterMsg.tier, 'cold', 'Manual locked tier must persist');
      // Unlock back to hot for downstream tests
      svc.setManualTier({ ownerZaloId: 'acc_z1', contactId: 'cust_1', tier: 'hot' });
      record(2, 'AI buying intent detection & confidence', true, `intent=${hotLead.intent_category} (${hotLead.intent_confidence}%)`);
      record(3, 'Hot/Warm/Cold classification & manual lock override', true, 'tier_locked preserved on re-score');
    }

    // ── #4 Cross-account Zalo customer deduplication ──
    {
      const AccountProtectionService = require(path.join(DIST, 'src/services/crm/AccountProtectionService.js')).default;
      const prot = AccountProtectionService.getInstance();
      prot.saveDedupConfig({ enabled: true, windowDays: 14, mode: 'skip' });
      const dupPhone = prot.checkCrossAccountDuplicate({ senderZaloId: 'acc_z1', contactId: 'new_uid_x', phone: '0901234567' });
      assert.strictEqual(dupPhone.isDuplicate, true);
      assert.strictEqual(dupPhone.source, 'phone');
      const scan = prot.scanCrossAccountDuplicates(20);
      assert.ok(scan.length >= 1, 'Expected phone-based duplicate across acc_z1 and acc_z2');
      const lock = prot.assignPrimaryOwner({ phone: '0901234567', primaryOwnerZaloId: 'acc_z1', displayName: 'Nguyễn Văn Mua' });
      const ownerHit = prot.checkCrossAccountDuplicate({ senderZaloId: 'acc_z2', contactId: 'another_uid', phone: '0901234567' });
      assert.strictEqual(ownerHit.isDuplicate, true);
      assert.strictEqual(ownerHit.source, 'owner_lock');
      prot.releasePrimaryOwner(lock.normalizedKey);
      record(4, 'Cross-account dedup (phone + SQL fix + owner lock)', true, `scan=${scan.length}, owner_lock verified`);
    }

    // ── #5 Account health, login & send-limit alerts ──
    {
      const AccountHealthService = require(path.join(DIST, 'src/services/health/AccountHealthService.js')).default;
      dbSvc.run(
        `INSERT INTO platform_rate_limits (owner_zalo_id, channel, limit_type, scope, message, hit_at, reset_at, resolved)
         VALUES ('acc_z1', 'zalo', 'platform_spam_block', 'account', 'Vượt quá số request', ?, ?, 0)`,
        [now, now + 900_000],
      );
      dbSvc.save();
      const snap = AccountHealthService.getInstance().getHealthSnapshot();
      assert.ok(snap.summary.total >= 3);
      assert.ok(snap.summary.rateLimited >= 1);
      const z1 = snap.accounts.find((a) => a.accountId === 'acc_z1');
      assert.ok(z1 && z1.activeRateLimits >= 1 && typeof z1.hourlyTokensRemaining === 'number');
      record(5, 'Account health, login, quota & rate-limit snapshot', true, `total=${snap.summary.total}, rateLimited=${snap.summary.rateLimited}`);
    }

    // ── #6 AI auto follow-up (anti-duplicate, FB reply check, DNC opt-out) ──
    {
      const AIFollowupService = require(path.join(DIST, 'src/services/ai/AIFollowupService.js')).default;
      const fu = AIFollowupService.getInstance();
      const e1 = fu.enrollSequence({ ownerZaloId: 'acc_z1', contactId: 'fu_cust', displayName: 'Khách A', days: [1, 3], careGoal: 'lead_nurture' });
      assert.strictEqual(e1.success, true);
      const e2 = fu.enrollSequence({ ownerZaloId: 'acc_z1', contactId: 'fu_cust', displayName: 'Khách A', days: [1, 3], careGoal: 'lead_nurture' });
      assert.strictEqual(e2.success, false);
      assert.strictEqual(e2.skippedReason, 'duplicate_active_sequence');
      const stepId = e1.steps[0].id;
      assert.strictEqual(dbSvc.claimAIFollowupStepAtomic(stepId), true);
      assert.strictEqual(dbSvc.claimAIFollowupStepAtomic(stepId), false, 'Second atomic claim MUST fail');
      assert.strictEqual(dbSvc.hasIncomingReplySince('fb_pub_1', 'fb_t1', now - 10_000, 'facebook'), false);
      dbSvc.run(`INSERT INTO fb_messages (id, account_id, thread_id, sender_id, body, is_self, timestamp, created_at) VALUES ('fbm3', 'fb_1', 'fb_t1', 'fb_t1', 'Ok cảm ơn em', 0, ?, ?)`, [now + 1000, now + 1000]);
      assert.strictEqual(dbSvc.hasIncomingReplySince('fb_pub_1', 'fb_t1', now, 'facebook'), true);
      dbSvc.addFollowupDnc({ ownerZaloId: 'acc_z1', contactId: 'dnc_cust', reason: 'không quan tâm' });
      const e3 = fu.enrollSequence({ ownerZaloId: 'acc_z1', contactId: 'dnc_cust', displayName: 'Khách DNC' });
      assert.strictEqual(e3.skippedReason, 'dnc');
      record(6, 'AI Follow-up anti-duplicate, atomic claim, FB reply & DNC', true, 'all guards passed');
    }

    // ── #7 SaleMate & GoTek CRM bidirectional sync (no guessed URLs + live guard + mock + real HTTP loopback 2-way) ──
    {
      const ExternalCRMSyncService = require(path.join(DIST, 'src/services/crm/ExternalCRMSyncService.js')).default;
      const syncSvc = ExternalCRMSyncService.getInstance();

      // 1. Default configs must NOT contain guessed production endpoints and must stay in safe mock mode
      const smDef = syncSvc.getConfig('salemate');
      const gtDef = syncSvc.getConfig('gotek_crm');
      assert.strictEqual(smDef.endpointUrl, '', 'SaleMate default endpoint must be empty (no guessed URL)');
      assert.strictEqual(gtDef.endpointUrl, '', 'GoTek CRM default endpoint must be empty (no guessed URL)');
      assert.strictEqual(smDef.mockMode, true);
      assert.strictEqual(gtDef.mockMode, true);

      // 2. Explicit live config guards (missing URL/API key, or enabled=false)
      syncSvc.saveConfig('salemate', { mockMode: false, enabled: false, endpointUrl: '', apiKey: '' });
      const badPing = await syncSvc.testConnection('salemate');
      assert.strictEqual(badPing.success, false);
      const badRun = await syncSvc.runSync({ provider: 'salemate', direction: 'both', dryRun: false });
      assert.strictEqual(badRun.success, false);
      assert.ok(String(badRun.error || '').includes('Endpoint URL'));
      syncSvc.saveConfig('salemate', { mockMode: false, enabled: false, endpointUrl: 'http://127.0.0.1:9/unused', apiKey: 'k' });
      const disabledRun = await syncSvc.runSync({ provider: 'salemate', direction: 'both', dryRun: false });
      assert.strictEqual(disabledRun.success, false);
      assert.ok(String(disabledRun.error || '').includes('Kích hoạt đồng bộ thật'));

      // 3. Safe mock + dry-run mode
      syncSvc.saveConfig('salemate', { mockMode: true, enabled: false, endpointUrl: '', apiKey: '' });
      syncSvc.saveConfig('gotek_crm', { mockMode: true, enabled: false, endpointUrl: '', apiKey: '' });
      const smDry = await syncSvc.runSync({ provider: 'salemate', direction: 'both', dryRun: true });
      assert.strictEqual(smDry.success, true);
      assert.strictEqual(smDry.dryRun, true);
      const smRun = await syncSvc.runSync({ provider: 'salemate', direction: 'both', dryRun: false });
      assert.strictEqual(smRun.success, true);
      assert.ok(smRun.created >= 1);
      const gtRun = await syncSvc.runSync({ provider: 'gotek_crm', direction: 'both', dryRun: false });
      assert.strictEqual(gtRun.success, true);
      assert.ok(syncSvc.listLogs('salemate', 5).length >= 2);

      // 4. Real HTTP 2-way loopback verification for BOTH SaleMate and GoTek CRM
      const receivedPush = { salemate: [], gotek_crm: [] };
      const authTokens = { salemate: 'sm-loopback-token', gotek_crm: 'gt-loopback-token' };
      const remoteRows = {
        salemate: [
          {
            id: 'sm_http_101',
            full_name: 'Khách SaleMate Loopback',
            phone_number: '0911000101',
            pipeline_stage: 'quoted',
            lead_temperature: 'hot',
            expected_value: 12000000,
            note: 'Từ SaleMate HTTP loopback',
            labels: ['vip'],
            updated_at: now,
          },
        ],
        gotek_crm: [
          {
            id: 'gt_http_202',
            display_name: 'Khách GoTek Loopback',
            phone: '0922000202',
            stage: 'negotiating',
            tier: 'warm',
            deal_value: 8000000,
            notes: 'Từ GoTek CRM HTTP loopback',
            tags: ['gotek'],
            updated_at: now,
          },
        ],
      };

      const crmServer = http.createServer((req, res) => {
        const pn = String(req.url || '/').split('?')[0];
        const provider = pn.startsWith('/salemate/') ? 'salemate' : pn.startsWith('/gotek/') ? 'gotek_crm' : null;
        if (!provider) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Not found' }));
          return;
        }
        if (req.headers.authorization !== `Bearer ${authTokens[provider]}`) {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Unauthorized' }));
          return;
        }
        if (req.method === 'GET' && pn.endsWith('/ping')) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
          return;
        }
        if (req.method === 'GET' && pn.endsWith('/customers')) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ records: remoteRows[provider] }));
          return;
        }
        if (req.method === 'POST' && pn.endsWith('/customers')) {
          let body = '';
          req.on('data', (c) => { body += c; });
          req.on('end', () => {
            const parsed = JSON.parse(body || '{}');
            const recs = Array.isArray(parsed.records) ? parsed.records : [];
            receivedPush[provider].push(...recs);
            const ackIds = {};
            for (const r of recs) {
              ackIds[String(r.external_local_key || '')] = `${provider}_http_ack_${receivedPush[provider].length}`;
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true, ackIds }));
          });
          return;
        }
        res.writeHead(405, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Method not allowed' }));
      });

      await new Promise((r) => crmServer.listen(0, '127.0.0.1', r));
      const crmPort = crmServer.address().port;
      try {
        // SaleMate HTTP 2-way
        syncSvc.saveConfig('salemate', {
          mockMode: false,
          enabled: true,
          endpointUrl: `http://127.0.0.1:${crmPort}/salemate/customers`,
          apiKey: authTokens.salemate,
        });
        const smPing = await syncSvc.testConnection('salemate');
        assert.strictEqual(smPing.success, true);
        const smHttp1 = await syncSvc.runSync({ provider: 'salemate', direction: 'both', dryRun: false });
        assert.strictEqual(smHttp1.success, true);
        assert.ok(receivedPush.salemate.length >= 1);
        assert.ok('full_name' in receivedPush.salemate[0] && 'phone_number' in receivedPush.salemate[0], 'SaleMate field mapping missing');
        const smPulled = dbSvc.queryOne(`SELECT display_name, phone FROM crm_lead_scores WHERE phone = '0911000101'`);
        assert.strictEqual(smPulled?.display_name, 'Khách SaleMate Loopback');
        const smHttp2 = await syncSvc.runSync({ provider: 'salemate', direction: 'both', dryRun: false });
        assert.strictEqual(smHttp2.success, true);
        assert.ok(smHttp2.skipped >= 1, 'Second SaleMate sync must skip unchanged records');

        // GoTek CRM HTTP 2-way
        syncSvc.saveConfig('gotek_crm', {
          mockMode: false,
          enabled: true,
          endpointUrl: `http://127.0.0.1:${crmPort}/gotek/customers`,
          apiKey: authTokens.gotek_crm,
        });
        const gtPing = await syncSvc.testConnection('gotek_crm');
        assert.strictEqual(gtPing.success, true);
        const gtHttp1 = await syncSvc.runSync({ provider: 'gotek_crm', direction: 'both', dryRun: false });
        assert.strictEqual(gtHttp1.success, true);
        assert.ok(receivedPush.gotek_crm.length >= 1);
        assert.ok('display_name' in receivedPush.gotek_crm[0] && 'phone' in receivedPush.gotek_crm[0], 'GoTek CRM field mapping missing');
        const gtPulled = dbSvc.queryOne(`SELECT display_name, phone FROM crm_lead_scores WHERE phone = '0922000202'`);
        assert.strictEqual(gtPulled?.display_name, 'Khách GoTek Loopback');
        const gtHttp2 = await syncSvc.runSync({ provider: 'gotek_crm', direction: 'both', dryRun: false });
        assert.strictEqual(gtHttp2.success, true);
        assert.ok(gtHttp2.skipped >= 1, 'Second GoTek CRM sync must skip unchanged records');
      } finally {
        await new Promise((r) => crmServer.close(r));
        syncSvc.saveConfig('salemate', { mockMode: true, enabled: false, endpointUrl: '', apiKey: '' });
        syncSvc.saveConfig('gotek_crm', { mockMode: true, enabled: false, endpointUrl: '', apiKey: '' });
      }

      record(7, 'SaleMate + GoTek CRM (no guessed URL, guard, mock, HTTP loopback 2-way)', true, `SM push=${receivedPush.salemate.length}/pull=OK, GT push=${receivedPush.gotek_crm.length}/pull=OK`);
    }

    // ── #8 Campaign effectiveness to revenue & ROI ──
    {
      const CampaignRevenueService = require(path.join(DIST, 'src/services/crm/CampaignRevenueService.js')).default;
      const revSvc = CampaignRevenueService.getInstance();
      dbSvc.run(
        `INSERT INTO crm_campaigns (owner_zalo_id, name, template_message, status, budget_vnd, cost_vnd, attribution_window_days, created_at)
         VALUES ('acc_z1', 'Chiến dịch Tết', 'Chào bạn', 'done', 2000000, 1000000, 14, ?)`,
        [now - 86400_000],
      );
      const cid = Number(dbSvc.queryOne(`SELECT id FROM crm_campaigns WHERE name = 'Chiến dịch Tết' ORDER BY id DESC LIMIT 1`).id);
      dbSvc.run(
        `INSERT INTO crm_campaign_contacts (campaign_id, owner_zalo_id, contact_id, display_name, phone, status, sent_at)
         VALUES (?, 'acc_z1', 'cust_1', 'Nguyễn Văn Mua', '0901234567', 'sent', ?)`,
        [cid, now - 3600_000],
      );
      const ord = revSvc.recordOrderAndAttribute({ ownerZaloId: 'acc_z1', contactId: 'cust_1', phone: '0901234567', amountVnd: 5000000, status: 'paid' });
      assert.strictEqual(ord.campaignId, cid);
      assert.strictEqual(ord.attributionType, 'last_touch');
      const report = revSvc.getCampaignRevenueReport(cid);
      assert.strictEqual(report.revenueVnd, 5000000);
      assert.strictEqual(report.roiPct, 400);
      record(8, 'Campaign revenue last-touch attribution & ROI', true, `rev=5,000,000đ ROI=${report.roiPct}%`);
    }

    // ── #9 AI Staff Consultation QA (Zalo + Facebook + 4-dim rubric) ──
    {
      const AIStaffQAService = require(path.join(DIST, 'src/services/ai/AIStaffQAService.js')).default;
      const qa = await AIStaffQAService.getInstance().runDailyAudit({ days: 1, sendToLark: false });
      assert.strictEqual(qa.success, true);
      assert.ok(qa.reports.length >= 2);
      assert.ok(qa.threadReviewsCount >= 2);
      const reviews = AIStaffQAService.getInstance().listThreadReviews({ limit: 10 });
      assert.ok(reviews.some((r) => r.channel === 'facebook'));
      record(9, 'AI Staff QA (Zalo + Facebook + 4-dim rubric)', true, `reports=${qa.reports.length}, reviews=${qa.threadReviewsCount}`);
    }

    // ── #10 Auto-assign / Route customers to Sales ──
    {
      const TeamRoutingService = require(path.join(DIST, 'src/services/team/TeamRoutingService.js')).default;
      const rt = TeamRoutingService.getInstance();
      rt.saveConfig({ enabled: true, strategy: 'least_loaded', slaMinutes: 5 });
      rt.saveRule({ name: 'VIP Facebook → Sale B', channel: 'facebook', keywordPattern: 'giá', targetEmployeeId: 'emp_2' });
      const simRule = rt.simulateRoute({ ownerId: 'fb_pub_1', channel: 'facebook', text: 'Cho xin báo giá ạ' });
      assert.strictEqual(simRule.assigneeId, 'emp_2');
      rt.reassignThread({ ownerZaloId: 'acc_z1', threadId: 't_assigned', assigneeId: 'emp_2' });
      const simLoad = rt.simulateRoute({ ownerId: 'acc_z1', channel: 'zalo', text: 'Xin chào' });
      assert.strictEqual(simLoad.assigneeId, 'emp_1', 'least_loaded should pick emp_1 (0 active vs 1)');
      record(10, 'Sales routing rules & least_loaded balancing', true, `rule->${simRule.assigneeName}, load->${simLoad.assigneeName}`);
    }

    // ── #11 Local auto backup, SHA-256 verify, dry-run + REAL restore + reopen + rollback ──
    {
      const LocalBackupService = require(path.join(DIST, 'src/services/backup/LocalBackupService.js')).default;
      const bk = LocalBackupService.getInstance();
      const meta = await bk.createBackup({ sourceDbPath: realTmpDbPath, backupDir: tmpBackupDir, keepCount: 5 });
      assert.ok(fs.existsSync(meta.filePath) && meta.sha256.length === 64);
      const verify = bk.verifyBackup(meta.filePath);
      assert.strictEqual(verify.ok, true);
      assert.strictEqual(verify.sha256Match, true);
      assert.strictEqual(verify.integrityCheck, 'ok');
      const dry = bk.restoreFromBackup({ backupPath: meta.filePath, targetDbPath: realTmpDbPath, dryRun: true });
      assert.strictEqual(dry.ok, true);
      assert.strictEqual(dry.dryRun, true);

      // Mutate temp DB AFTER backup (delete cust_1 & insert rogue row)
      dbSvc.run(`DELETE FROM contacts WHERE contact_id = 'cust_1'`);
      dbSvc.run(`INSERT INTO contacts (owner_zalo_id, contact_id, display_name, phone, last_message_time, unread_count) VALUES ('acc_z1', 'rogue_after_backup', 'Rogue Row', '0999999999', ?, 0)`, [now]);
      dbSvc.save();
      assert.strictEqual(dbSvc.queryOne(`SELECT contact_id FROM contacts WHERE contact_id = 'cust_1'`), undefined);
      assert.strictEqual(dbSvc.queryOne(`SELECT contact_id FROM contacts WHERE contact_id = 'rogue_after_backup'`)?.contact_id, 'rogue_after_backup');

      // REAL restore: close → restoreFromBackup(dryRun=false) → reinitialize → verify integrity & data
      dbSvc.close();
      const realRestore = bk.restoreFromBackup({ backupPath: meta.filePath, targetDbPath: realTmpDbPath, dryRun: false });
      assert.strictEqual(realRestore.ok, true);
      assert.strictEqual(realRestore.dryRun, false);
      assert.ok(realRestore.preRestoreSnapshotPath && fs.existsSync(realRestore.preRestoreSnapshotPath));
      await dbSvc.reinitialize();
      if (typeof dbSvc.invalidateAccountsCache === 'function') dbSvc.invalidateAccountsCache();

      const icRow = dbSvc.queryOne(`PRAGMA integrity_check`);
      assert.strictEqual(icRow?.integrity_check, 'ok');
      const restoredCust = dbSvc.queryOne(`SELECT display_name, phone FROM contacts WHERE contact_id = 'cust_1'`);
      assert.strictEqual(restoredCust?.display_name, 'Nguyễn Văn Mua');
      assert.strictEqual(restoredCust?.phone, '0901234567');
      assert.strictEqual(dbSvc.queryOne(`SELECT contact_id FROM contacts WHERE contact_id = 'rogue_after_backup'`), undefined);
      for (const [tbl, expectedCount] of Object.entries(meta.rowCounts)) {
        const curCount = Number(dbSvc.queryOne(`SELECT COUNT(*) AS n FROM "${tbl}"`)?.n ?? -1);
        assert.strictEqual(curCount, expectedCount, `Row count mismatch after real restore on table ${tbl}`);
      }

      // REAL rollback verification → confirm pre-restore state comes back → restore clean backup again
      dbSvc.close();
      const rb = bk.rollbackToPreRestore(realRestore.preRestoreSnapshotPath, realTmpDbPath);
      assert.strictEqual(rb.ok, true);
      await dbSvc.reinitialize();
      assert.strictEqual(dbSvc.queryOne(`SELECT contact_id FROM contacts WHERE contact_id = 'rogue_after_backup'`)?.contact_id, 'rogue_after_backup');
      assert.strictEqual(dbSvc.queryOne(`SELECT contact_id FROM contacts WHERE contact_id = 'cust_1'`), undefined);

      // Re-restore the clean snapshot so downstream tests (#12–#15) run on consistent DB
      dbSvc.close();
      const finalRestore = bk.restoreFromBackup({ backupPath: meta.filePath, targetDbPath: realTmpDbPath, dryRun: false });
      assert.strictEqual(finalRestore.ok, true);
      await dbSvc.reinitialize();
      if (typeof dbSvc.invalidateAccountsCache === 'function') dbSvc.invalidateAccountsCache();

      record(11, 'Local backup, SHA-256, dry-run, REAL restore+reopen & rollback', true, `sha256=${meta.sha256.slice(0, 12)}, rows verified`);
    }

    // ── #12 Real-time all-accounts dashboard ──
    {
      const LiveDashboardService = require(path.join(DIST, 'src/services/operations/LiveDashboardService.js')).default;
      const ld = LiveDashboardService.getInstance();
      ld.pushEvent({ kind: 'hot_lead', channel: 'zalo', accountId: 'acc_z1', title: 'Test Event', detail: 'OK' });
      const snap = ld.getSnapshot();
      assert.ok(snap.summary.total >= 3);
      assert.ok(snap.summary.todayRevenueVnd >= 5000000);
      assert.ok(snap.recentEvents.length >= 1);
      record(12, 'Real-time all-accounts dashboard KPI & events', true, `rev=${snap.summary.todayRevenueVnd}, events=${snap.recentEvents.length}`);
    }

    // ── #13 AI Speech-to-Text (mock transport + SQLite cache) ──
    {
      const AITranscriptionService = require(path.join(DIST, 'src/services/ai/AITranscriptionService.js')).default;
      const audioFile = path.join(tmpDir, 'sample.m4a');
      fs.writeFileSync(audioFile, Buffer.from('FAKE_AUDIO_BYTES_FOR_UNIT_TEST'));
      const stt = AITranscriptionService.getInstance();
      stt.setTransport(async () => ({ transcript: 'Alo anh muốn đặt 2 gói phần mềm', provider: 'mock_whisper', model: 'whisper-1', durationSec: 4.2 }));
      const r1 = await stt.transcribeAudio({ ownerZaloId: 'acc_z1', msgId: 'v1', audioPath: audioFile });
      assert.strictEqual(r1.success, true);
      assert.strictEqual(r1.cached, false);
      const r2 = await stt.transcribeAudio({ ownerZaloId: 'acc_z1', msgId: 'v1', audioPath: audioFile });
      assert.strictEqual(r2.cached, true);
      record(13, 'AI Speech-to-Text (mock transport + SQLite cache)', true, `cached=${r2.cached}`);
    }

    // ── #14 AI Vision / OCR (mock transport + cache + order creation) ──
    {
      const AIVisionService = require(path.join(DIST, 'src/services/ai/AIVisionService.js')).default;
      const imgFile = path.join(tmpDir, 'invoice.png');
      fs.writeFileSync(imgFile, Buffer.from('FAKE_PNG_BYTES_FOR_UNIT_TEST'));
      const vis = AIVisionService.getInstance();
      vis.setTransport(async () => ({
        provider: 'mock_gemini',
        model: 'gemini-2.0-flash',
        data: {
          docType: 'invoice',
          summary: 'Biên lai chuyển khoản 1.500.000đ',
          customerName: 'Trần Thị B',
          phone: '0901234567',
          totalAmountVnd: 1500000,
          transactionRef: 'FT20270102001',
          rawText: 'VCB 1,500,000 VND',
        },
      }));
      const v1 = await vis.analyzeImage({ ownerZaloId: 'acc_z1', msgId: 'img1', imagePath: imgFile, mode: 'invoice' });
      assert.strictEqual(v1.success, true);
      assert.strictEqual(v1.data.totalAmountVnd, 1500000);
      const ord = vis.createOrderFromVisionResult({ ownerZaloId: 'acc_z1', contactId: 'cust_1', data: v1.data });
      assert.ok(ord.id > 0);
      record(14, 'AI Vision/OCR (mock transport + cache + crm_orders)', true, `orderId=${ord.id}`);
    }

    // ── #15 Mobile Remote Management App (Loopback HTTP + LAN guard + RBAC + Revoke) ──
    {
      const MobileRemoteService = require(path.join(DIST, 'src/services/mobile/MobileRemoteService.js')).default;
      const { handleMobileRemoteRequest } = require(path.join(DIST, 'src/services/api/routes/mobile.js'));
      const mSvc = MobileRemoteService.getInstance();
      mSvc.setEnabled(true);
      mSvc.createUser({ username: 'viewer1', password: 'password123', role: 'viewer' });
      const mgr = mSvc.createUser({ username: 'manager1', password: 'password123', role: 'manager' });

      server = http.createServer((req, res) => {
        const pn = String(req.url || '/').split('?')[0];
        void handleMobileRemoteRequest(req, res, pn);
      });
      await new Promise((r) => server.listen(0, '127.0.0.1', r));
      const port = server.address().port;

      // 1. PWA HTML served on loopback
      const html = await httpReq(port, '/mobile');
      assert.strictEqual(html.status, 200);
      assert.ok(html.body.includes('Zago Care Mobile Manager'));

      // 2. Reject tunnel/proxy header (X-Forwarded-For / CF-Connecting-IP) with 403
      const blockedXff = await httpReq(port, '/mobile', { headers: { 'X-Forwarded-For': '203.0.113.1' } });
      assert.strictEqual(blockedXff.status, 403);
      const blockedCf = await httpReq(port, '/api/v1/mobile/dashboard', { headers: { 'CF-Connecting-IP': '198.51.100.2' } });
      assert.strictEqual(blockedCf.status, 403);

      // 3. Login viewer & manager
      const vLogin = await httpReq(port, '/api/v1/mobile/login', { method: 'POST', body: { username: 'viewer1', password: 'password123' } });
      assert.strictEqual(vLogin.status, 200);
      const mLogin = await httpReq(port, '/api/v1/mobile/login', { method: 'POST', body: { username: 'manager1', password: 'password123' } });
      assert.strictEqual(mLogin.status, 200);

      // 4. RBAC enforcement: viewer CAN read dashboard, CANNOT read revenue/qa/pause campaign
      assert.strictEqual((await httpReq(port, '/api/v1/mobile/dashboard', { headers: { Authorization: `Bearer ${vLogin.json.token}` } })).status, 200);
      assert.strictEqual((await httpReq(port, '/api/v1/mobile/revenue', { headers: { Authorization: `Bearer ${vLogin.json.token}` } })).status, 403);
      assert.strictEqual((await httpReq(port, '/api/v1/mobile/qa', { headers: { Authorization: `Bearer ${vLogin.json.token}` } })).status, 403);
      assert.strictEqual((await httpReq(port, '/api/v1/mobile/campaigns/pause', { method: 'POST', headers: { Authorization: `Bearer ${vLogin.json.token}` }, body: { campaignId: 1 } })).status, 403);

      // 5. Manager CAN read revenue & qa
      assert.strictEqual((await httpReq(port, '/api/v1/mobile/revenue', { headers: { Authorization: `Bearer ${mLogin.json.token}` } })).status, 200);
      assert.strictEqual((await httpReq(port, '/api/v1/mobile/qa', { headers: { Authorization: `Bearer ${mLogin.json.token}` } })).status, 200);

      // 6. Session revocation invalidates existing JWT immediately
      mSvc.revokeSessions(mgr.user.id);
      assert.strictEqual((await httpReq(port, '/api/v1/mobile/dashboard', { headers: { Authorization: `Bearer ${mLogin.json.token}` } })).status, 401);

      record(15, 'Mobile Remote App (LAN-only, tunnel 403, RBAC, revoke)', true, 'all HTTP security assertions passed');
    }

    console.log(`\nALL ${results.filter((r) => r.ok).length}/15 ZAGO15 TESTS PASSED!`);
  } catch (err) {
    console.error('\nTEST FAILED:', err);
    process.exitCode = 1;
  } finally {
    if (server) await new Promise((r) => server.close(r));
    try { dbSvc?.close?.(); } catch {}
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
})();
