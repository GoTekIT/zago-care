# ZAGO15 Status — ZaGo Care (Go GoTek)

> **Ngày cập nhật:** 2027-01-02 (theo giờ máy cục bộ)  
> **Base commit:** `1eb0b5b2` (`v2.2.11`) — **KHÔNG** `git push`, **KHÔNG** `git tag`, **KHÔNG** phát hành release, **KHÔNG** `git add .`.  
> **Phạm vi kiểm thử:** Chỉ chạy trên SQLite tạm trong `os.tmpdir()`, mock transport, và HTTP loopback `127.0.0.1` (cổng ephemeral). **Không** gửi tin nhắn thật, **không** đồng bộ production, **không** mở mạng công khai, **không** vượt quyền riêng tư Zalo.

---

## 1. Kết quả kiểm tra tự động & build

| Lệnh kiểm tra | Kết quả |
| --- | --- |
| `npx tsc -p tsconfig.electron.prod.json` | **EXIT 0** (0 lỗi TypeScript Electron/services/IPC) |
| `NODE_ENV=production BUILD_TARGET=production npx vite build` | **EXIT 0** (4.505 modules transformed, 28,68s) |
| `ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron scripts/test-zago15-all.cjs` | **EXIT 0 — `ALL 15/15 ZAGO15 TESTS PASSED!`** |
| `git diff --check` | **EXIT 0** (không lỗi khoảng trắng / conflict markers) |
| `git check-ignore -v scripts/test-zago15-all.cjs` | **EXIT 0** — `.gitignore:21:!scripts/test-zago15-all.cjs` (`?? scripts/test-zago15-all.cjs`) |

### Kết quả chi tiết từng test (`scripts/test-zago15-all.cjs`)

```text
[PASS] #01 Zalo group roster 4-state status & privacy guard — restricted/complete/partial/error + DB persisted
[PASS] #02 AI buying intent detection & confidence — intent=buying_ready (92%)
[PASS] #03 Hot/Warm/Cold classification & manual lock override — tier_locked preserved on re-score
[PASS] #04 Cross-account dedup (phone + SQL fix + owner lock) — scan=1, owner_lock verified
[PASS] #05 Account health, login, quota & rate-limit snapshot — total=3, rateLimited=1
[PASS] #06 AI Follow-up anti-duplicate, atomic claim, FB reply & DNC — all guards passed
[PASS] #07 SaleMate + GoTek CRM (no guessed URL, guard, mock, HTTP loopback 2-way) — SM push=2/pull=OK, GT push=4/pull=OK
[PASS] #08 Campaign revenue last-touch attribution & ROI — rev=5,000,000đ ROI=400%
[PASS] #09 AI Staff QA (Zalo + Facebook + 4-dim rubric) — reports=3, reviews=3
[PASS] #10 Sales routing rules & least_loaded balancing — rule->Sale B, load->Sale A
[LocalBackup] Created verified backup zago-backup-2027-01-02T13-08-41-050Z.db (1304 KB, sha256=73ac38ac0085)
[PASS] #11 Local backup, SHA-256, dry-run, REAL restore+reopen & rollback — sha256=73ac38ac0085, rows verified
[PASS] #12 Real-time all-accounts dashboard KPI & events — rev=5000000, events=1
[PASS] #13 AI Speech-to-Text (mock transport + SQLite cache) — cached=true
[PASS] #14 AI Vision/OCR (mock transport + cache + crm_orders) — orderId=2
[PASS] #15 Mobile Remote App (LAN-only, tunnel 403, RBAC, revoke) — all HTTP security assertions passed

ALL 15/15 ZAGO15 TESTS PASSED!
```

---

## 2. Bảng tổng hợp 15 mục ZAGO15

| # | Mức ưu tiên | Hạng mục | Trạng thái | Kiểm thử tự động (giả lập) | Chưa kiểm thử live (giới hạn an toàn) |
| --- | --- | --- | --- | --- | --- |
| 1 | Rất cao | Kiểm tra quyền & độ đầy đủ thành viên nhóm Zalo (4 trạng thái, không vượt quyền) | Hoàn tất UI + Backend | PASS `#01` | Chưa gọi Zalo API thật trên nhóm ẩn thực tế |
| 2 | Rất cao | AI nhận biết nhu cầu mua (`intent_category`, `intent_confidence`) | Hoàn tất UI + Backend | PASS `#02` | Chưa gọi LLM cloud thật (test rule deterministic) |
| 3 | Rất cao | Phân loại khách Nóng / Ấm / Lạnh + khóa thủ công (`tier_locked`) | Hoàn tất UI + Backend | PASS `#03` | Chưa nghiệm thu UX trực tiếp trên hồ sơ thật |
| 4 | Rất cao | Chống trùng khách đa tài khoản Zalo + khóa phụ trách chính | Hoàn tất UI + Backend | PASS `#04` | Chưa chạy chiến dịch gửi thật |
| 5 | Rất cao | Cảnh báo sức khỏe tài khoản, đăng nhập, quota warm-up & hạn mức gửi | Hoàn tất UI + Backend | PASS `#05` | Chưa kết nối session Zalo/FB/TG live |
| 6 | Rất cao | AI tự chăm sóc (Follow-up) khách chưa phản hồi, chống trùng, DNC & dừng khi trả lời | Hoàn tất UI + Backend | PASS `#06` | Chưa gửi tin follow-up thật |
| 7 | Rất cao | Đồng bộ khách 2 chiều với cả **SaleMate** và **GoTek CRM** | Hoàn tất UI + Backend | PASS `#07` | Mặc định `mockMode: true`, chưa gọi prod endpoint |
| 8 | Cao | Đo hiệu quả chiến dịch tới doanh thu & ROI (last-touch attribution) | Hoàn tất UI + Backend | PASS `#08` | Chưa nối webhook thanh toán thật |
| 9 | Cao | AI đánh giá chất lượng tư vấn nhân viên (Zalo + Facebook + rubric 4 tiêu chí) | Hoàn tất UI + Backend | PASS `#09` | Chưa chạy chấm điểm LLM cloud live |
| 10 | Cao | Tự chia khách cho Sales (rule + `least_loaded` / `round_robin` + SLA) | Hoàn tất UI + Backend | PASS `#10` | Chưa thử nhiều máy nhân sự LAN thật |
| 11 | Cao | Tự sao lưu & phục hồi có kiểm tra (SHA-256 + `PRAGMA integrity_check` + dry-run + rollback) | Hoàn tất UI + Backend | PASS `#11` | Chưa test phục hồi trên DB production >3 GB |
| 12 | Cao | Dashboard tất cả tài khoản thời gian thực | Hoàn tất UI + Backend | PASS `#12` | Chưa đo tải live với >20 tài khoản thật |
| 13 | Tiếp theo | Chuyển thoại thành văn bản bằng AI (Whisper / Gemini + cache SQLite) | Hoàn tất UI + Backend | PASS `#13` | Test qua mock transport, chưa gọi Whisper/Gemini API thật |
| 14 | Tiếp theo | AI đọc ảnh đơn hàng, hóa đơn & thông tin sản phẩm (OCR + tạo đơn ERP) | Hoàn tất UI + Backend | PASS `#14` | Test qua mock transport, chưa gọi Vision API thật |
| 15 | Tiếp theo | Ứng dụng quản lý từ xa trên điện thoại (PWA LAN-only, Auth, RBAC, thu hồi phiên) | Hoàn tất UI + Backend | PASS `#15` | Chỉ test loopback `127.0.0.1`, chưa test từ thiết bị điện thoại qua Wi-Fi LAN |

---

## 3. Chi tiết từng mục (#1 – #15)

### #1. Kiểm tra quyền & độ đầy đủ danh sách thành viên nhóm Zalo
- **Code chính:**
  - `src/shared/zalo/groupRosterStatus.ts` (4 trạng thái: `complete`, `partial`, `restricted_permission`, `error`, hàm `classifyZaloRosterStatus`)
  - `gotek-backend/zaloRoster.mjs` (trả `status`, chặn đọc khi `lockViewMember = 1` không phải chủ/admin)
  - `src/services/api/routes/groups.ts` (`include_status=1`)
  - `src/services/database/DatabaseService.ts` (bảng `zalo_group_roster_status`, `upsertGroupRosterStatus`, `getGroupRosterStatus`, `listGroupRosterStatuses`)
  - `electron/ipc/zalo/zaloIpc.ts` (`zalo:setGroupRosterStatus`, `zalo:getGroupRosterStatuses`)
  - `src/ui/hooks/chat/useGroupMemberSync.ts` (ghi nhận trạng thái 4 mức sau mỗi lượt đồng bộ)
  - `src/ui/components/chat/groups/GroupInfoPanel.tsx` (thông báo `lockViewMember` rõ ràng)
  - `src/ui/components/crm/groups/GroupMembersTab.tsx` (đã gắn badge 4 trạng thái ngay trên header nhóm đang chọn, gỡ mô tả vượt quyền gây hiểu nhầm)
- **Cách dùng:** Mở **CRM → Nhóm → Thành viên nhóm**, chọn nhóm và bấm **Tải thông tin thành viên**; badge cạnh tên nhóm hiển thị rõ `Đầy đủ` / `Thiếu dữ liệu` / `Giới hạn quyền Zalo` / `Lỗi truy vấn`.
- **Giới hạn:** Tuyệt đối không vượt quyền `lockViewMember` của Zalo; chưa test trực tiếp trên nhóm Zalo thật bị ẩn.

### #2. AI nhận biết nhu cầu mua & #3. Phân loại Nóng / Ấm / Lạnh
- **Code chính:**
  - `src/services/ai/AILeadScoringService.ts` (`IntentCategory`, `intent_confidence`, `NEGATIVE_SIGNAL_PATTERN`, `setManualTier`, `getLeadByContact`, `getLeadsMapByOwner`, bảo toàn `tier_locked` / `manual_tier` khi quét lại hoặc có tin mới)
  - `src/services/database/DatabaseService.ts` (cột mới trên `crm_lead_scores`: `intent_category`, `intent_confidence`, `manual_tier`, `tier_locked`, `manual_override_at`, `campaign_id`)
  - `electron/ipc/growth/growthIpc.ts` (`growth:leads:get/map/setTier`)
  - `electron/ipc/operations/operationsSuiteIpc.ts` (sửa `'proposal'` → `'quoted'`, tôn trọng `tier_locked`)
  - `src/ui/components/crm/pipeline/KanbanPipelinePanel.tsx` (ngưỡng `warmThreshold`, nút khóa thủ công 1 chạm `N/Ấ/L`)
  - `src/ui/components/chat/info/Customer360AndSummaryCard.tsx` (hiển thị `profile360.leads`)
- **Cách dùng:** Vào **CRM → Pipeline Kanban** để xem mức độ Nóng/Ấm/Lạnh, chỉnh ngưỡng và khóa tay trạng thái từng khách; hoặc xem trực tiếp trong thẻ **Khách hàng 360°** ở khung chat.
- **Giới hạn:** Test tự động tắt LLM enrichment (`useAiEnrichment: false`); chưa kiểm tra gọi AI cloud live.

### #4. Chống trùng khách đa tài khoản Zalo
- **Code chính:**
  - `src/services/crm/AccountProtectionService.ts` (quét trùng theo SĐT & UID, bảng khóa `crm_dedup_owners`, `assignPrimaryOwner`, `releasePrimaryOwner`, `listPrimaryOwners`)
  - `src/services/crm/CRMQueueService.ts` (phát `crm:dedupWarning` ở chế độ `'warn'`, gắn `[Trùng khách]` ở chế độ `'skip'`)
  - `electron/ipc/growth/growthIpc.ts` (`growth:protection:checkDuplicate/assignOwner/releaseOwner/listOwners`)
  - `src/ui/components/crm/growth/GrowthAutomationPanel.tsx` (tab **Chống trùng**: nút **Khóa** ngay trên từng tài khoản trùng và bảng quản lý **Gỡ khóa**)
- **Cách dùng:** Mở **CRM → Tăng trưởng / Bảo vệ → Chống nhắn trùng**, quét danh sách trùng và bấm tài khoản muốn khóa phụ trách chính cho từng khách.

### #5. Cảnh báo sức khỏe tài khoản, đăng nhập & hạn mức gửi
- **Code chính:**
  - `src/services/health/AccountHealthService.ts` (tổng hợp Zalo, FB cá nhân/Fanpage E2EE, Telegram user/bot; kiểm tra `listenerActive`, quota warm-up ngày, token giờ, rate limit, monitor chủ động 60s đẩy `ops:healthUpdated`)
  - `electron/ipc/operations/operationsSuiteIpc.ts` (`ops:healthSnapshot`, có proxy về Boss)
  - `electron/main.ts` (khởi động / dừng monitor theo vòng đời app)
  - `src/ui/components/operations/OperationsSuitePanel.tsx` (hiển thị `rateLimited`, thanh quota token/warm-up)
- **Giới hạn:** Chưa test trên phiên Zalo/FB/TG thật.

### #6. AI tự chăm sóc khách chưa phản hồi (Follow-up)
- **Code chính:**
  - `src/services/ai/AIFollowupService.ts` (`OPT_OUT_PATTERNS` tiếng Việt mở rộng, lưu DNC realtime, chặn enroll trùng, `claimAIFollowupStepAtomic`, kiểm tra trùng đa tài khoản, chuẩn hóa ID Facebook, hỗ trợ `dryRun`)
  - `src/services/crm/CRMQueueService.ts` (`claimCRMFollowupAtomic`, kiểm tra phản hồi FB, chặn DNC)
  - `src/services/database/DatabaseService.ts` (bảng `ai_followup_dnc`, `hasIncomingReplySince` hỗ trợ FB `is_self = 0`, `claimAIFollowupStepAtomic`, `claimCRMFollowupAtomic`, CRUD DNC)
  - `electron/ipc/ai/aiAssistantIpc.ts` (`ai:followup:dncList`, `ai:followup:dncRemove`)
  - `src/ui/components/ai/GlobalAICopilotDrawer.tsx` (tab **Follow-up 1-3-7-30**: thêm mục thu gọn **Danh sách khách từ chối nhận tin / DNC** kèm nút **Bỏ chặn**)
- **Giới hạn:** Chưa gửi tin Follow-up thật ra Zalo/FB/TG.

### #7. Đồng bộ khách 2 chiều với cả SaleMate & GoTek CRM
- **Đối chiếu endpoint trong repo hiện có:**
  - Không tồn tại endpoint API của SaleMate trong mã nguồn (`https://api.salemate.vn/v1/customers` trước đó là URL suy đoán → **đã xóa**).
  - `gotek-backend/server.mjs` và `gotek-backend/gotek-zago-api.php` chỉ có `/api/leads/*`, `/api/dedup/*`, `/api/pipeline/*`, `/api/health` (và `/wp-json/zago/v1/*` tương ứng); **không** có `/wp-json/zago/v1/crm/customers` → **đã xóa**.
- **Code chính:**
  - `src/services/crm/ExternalCRMSyncService.ts` (`defaultConfig` đặt `endpointUrl: ''` và `mockMode: true` cho cả `salemate` và `gotek_crm`; thêm `validateLiveConfig()` bắt buộc Endpoint URL `http/https` hợp lệ + API Key + bật `enabled: true` trước khi đồng bộ thật; thêm `mapRemoteToCanonical()` chuẩn hóa phản hồi HTTP `pull` theo `fieldMap`; hỗ trợ `dryRun`, bảng `crm_sync_links`, `crm_sync_logs`, `crm_sync_retry_queue`)
  - `electron/ipc/growth/growthIpc.ts` (`crm:externalSync:*`)
  - `src/ui/components/crm/sync/ExternalCRMSyncPanel.tsx` (placeholder rõ ràng không suy đoán domain, thêm checkbox **"Kích hoạt đồng bộ thật"**, banner cảnh báo khi tắt Mock nhưng thiếu URL / API Key / chưa bật xác nhận)
- **Kiểm thử bổ sung (`#07 PASS`):** Khẳng định mặc định rỗng + `mockMode: true`; kiểm thử chặn thiếu URL / API Key / `enabled: false`; kiểm thử Mock + Dry-run; **dựng HTTP server loopback `127.0.0.1` kiểm thử 2 chiều thật (`ping`, `POST` push đúng `fieldMap`, `GET` pull về `crm_lead_scores`, chạy lượt 2 tự `skip`) cho CẢ `salemate` và `gotek_crm`** (`SM push=2/pull=OK, GT push=4/pull=OK`).
- **Giới hạn:** Chưa gọi endpoint production của SaleMate hoặc GoTek CRM.

### #8. Đo hiệu quả chiến dịch tới doanh thu & ROI
- **Code chính:**
  - `src/services/crm/CampaignRevenueService.ts` (last-touch attribution theo `attribution_window_days`, khớp SĐT/UID, tính doanh thu / ROI / AOV)
  - `src/services/database/DatabaseService.ts` (bảng `crm_orders`, cột `budget_vnd`, `cost_vnd`, `attribution_window_days` trên `crm_campaigns`)
  - `electron/ipc/crm/crmIpc.ts` (`crm:revenue:*`)
  - `src/ui/components/crm/campaigns/CampaignDetail.tsx` (badge doanh thu & ROI)

### #9. AI đánh giá chất lượng tư vấn nhân viên (Auto QA)
- **Code chính:**
  - `src/services/ai/AIStaffQAService.ts` (hỗ trợ cả Zalo và Facebook `fb_threads`/`fb_messages`, rubric 4 tiêu chí lưu ở `ai_staff_qa_thread_reviews`, sửa lỗi `db.runInsert` để `runDailyAudit` trả đủ `reports`)
  - `src/services/database/DatabaseService.ts` (bảng `ai_staff_qa_thread_reviews`)
  - `electron/ipc/operations/operationsSuiteIpc.ts` (`ops:staffQaThreadReviews`)
- **Giới hạn:** Test deterministic, chưa bật gửi báo cáo Lark thật hoặc chấm bằng LLM cloud thật.

### #10. Tự chia khách cho Sales
- **Code chính:**
  - `src/services/team/TeamRoutingService.ts` (sửa lỗi `listEmployees` dùng `employee_id`/`display_name`, chế độ `least_loaded` / `round_robin`, `maxActivePerRep`, bảng `team_routing_rules`, `reassignThread`, `simulateRoute`, `sla_due_at`, phát `chat:threadAssigned`, dùng `db.runInsert`)
  - `electron/ipc/operations/operationsSuiteIpc.ts` (`ops:routingRuleSave/Delete/Reassign`, mở rộng `ops:routingGet`)
- **Giới hạn:** Chưa test nhiều máy nhân sự chạy song song qua LAN thật.

### #11. Tự sao lưu & phục hồi có kiểm tra
- **Code chính:**
  - `src/services/backup/LocalBackupService.ts` (online SQLite `.backup()`, file `.meta.json` chứa SHA-256, giữ N bản mới nhất, `verifyBackup` chạy `PRAGMA integrity_check`, `restoreFromBackup({ dryRun })`, chụp pre-restore snapshot & rollback)
  - `electron/ipc/database/databaseIpc.ts` (`db:backup:*`; khi `dryRun: false` ở `db:backup:restore` và `db:backup:rollback` đã bổ sung `dbSvc.close()` trước khi tráo file và `await dbSvc.reinitialize()` trong `finally`)
  - `src/ui/components/settings/backup/LocalBackupSection.tsx` (gắn trong **Cài đặt → Lưu trữ**)
- **Kiểm thử bổ sung (`#11 PASS`):** Ngoài `createBackup`, `verifyBackup` và `dryRun: true`, đã biến đổi DB tạm (xóa `cust_1`, chèn `rogue_after_backup`), thực hiện **phục hồi thực** (`close()` → `restoreFromBackup(dryRun=false)` → `reinitialize()`), kiểm tra `PRAGMA integrity_check === 'ok'`, dữ liệu `cust_1` quay lại đúng, `rogue_after_backup` biến mất, toàn bộ số dòng `meta.rowCounts` khớp; sau đó kiểm thử **rollback thực** từ `preRestoreSnapshotPath` rồi phục hồi lại bản sạch.
- **Giới hạn:** Mới kiểm thử trên DB tạm; chưa stress-test trên DB thật >3 GB.

### #12. Dashboard tất cả tài khoản thời gian thực
- **Code chính:**
  - `src/services/operations/LiveDashboardService.ts` (ring buffer sự kiện, tổng hợp KPI & doanh thu trong ngày, đẩy `ops:liveDashboardEvent`)
  - `electron/ipc/operations/operationsSuiteIpc.ts` (`ops:liveDashboardSnapshot`)
  - `electron/main.ts` (khởi động service)
  - `src/ui/components/dashboard/RealtimeAccountsCommandCenter.tsx` (gắn trên đầu `Dashboard.tsx`)

### #13. Chuyển thoại thành văn bản bằng AI
- **Code chính:**
  - `src/services/ai/AITranscriptionService.ts` (OpenAI Whisper / Gemini `inlineData`, injectable mock transport, cache SQLite `message_transcriptions`)
  - `electron/ipc/ai/aiAssistantIpc.ts` (`ai:voice:transcribe`, `ai:voice:getTranscript`)
  - `src/ui/components/chat/messages/ChatWindowBubbles.tsx` (`VoiceBubble`: nút **AI chuyển văn bản** chỉ chạy **khi bấm** — không gọi IPC khi cuộn danh sách tin nhắn — và khung hiển thị văn bản dưới thanh phát)
- **Giới hạn:** Test dùng mock transport; chưa gọi Whisper/Gemini cloud API thật.

### #14. AI đọc ảnh đơn hàng, hóa đơn & thông tin sản phẩm (OCR)
- **Code chính:**
  - `src/services/ai/AIVisionService.ts` (Gemini / OpenAI / OpenRouter / Claude, injectable mock transport, cache SQLite `message_vision_results`, `createOrderFromVisionResult`)
  - `electron/ipc/ai/aiAssistantIpc.ts` (`ai:vision:analyzeImage`, `ai:vision:getResult`, `ai:vision:createOrderFromResult`)
  - `src/ui/components/chat/messages/ChatWindowBubbles.tsx` (`MediaBubble`: nút hover **AI đọc đơn / hóa đơn (OCR)** chỉ chạy **khi bấm** trên ảnh đã tải về máy, card kết quả + nút **Tạo đơn ERP**)
- **Giới hạn:** Test dùng mock transport; chưa gọi Vision API thật.

### #15. Ứng dụng quản lý từ xa trên điện thoại (LAN-only, Auth & RBAC)
- **Code chính:**
  - `src/services/api/http/ip.ts` (`isPrivateLanOrLoopback`, `isDirectLanRequest` — từ chối header proxy/tunnel như `X-Forwarded-For`, `CF-Connecting-IP`, `X-Real-IP`, `ngrok-trace-id`, `Forwarded`)
  - `src/services/mobile/MobileRemoteService.ts` (mặc định tắt, 4 vai trò `admin|manager|sales|viewer`, bcrypt + HMAC JWT, khóa tạm sau 5 lần sai, `token_version` thu hồi phiên tức thì, bảng `mobile_users`, `mobile_audit_logs`, sửa `db.runInsert`)
  - `src/services/mobile/mobileWebApp.ts` (giao diện PWA tại `/mobile`)
  - `src/services/api/routes/mobile.ts` (API `/api/v1/mobile/*`, cưỡng chế RBAC và LAN-only)
  - `src/services/http/HttpRelayService.ts` (gắn route trước `ApiPlatform`)
  - `electron/ipc/mobile/mobileRemoteIpc.ts`
  - `src/ui/components/settings/mobile/MobileRemoteSettingsPanel.tsx` (gắn trong **Cài đặt → Bảo mật**)
- **Giới hạn:** Đã test HTTP loopback `127.0.0.1` (cổng ephemeral), chặn header proxy 403, RBAC 403, thu hồi phiên 401; chưa thử bằng thiết bị điện thoại thật trong mạng Wi-Fi LAN.

---

## 4. Các lỗi thật có sẵn / phát sinh đã được phát hiện & sửa nhờ kiểm thử tự động

1. **`TeamRoutingService.listEmployees()`**: truy vấn sai cột `id` / `full_name` thay vì `employee_id` / `display_name` (trả về `[]` âm thầm trong production). **Đã sửa.**
2. **`AILeadScoringService.ts` (`BUYING_SIGNAL_RULES`)**: dùng `\b` của regex ASCII sau ký tự tiếng Việt có dấu (`báo giá`, `chốt luôn`, `ký hợp đồng`...) khiến rule mua hàng không khớp khoảng trắng. **Đã sửa.**
3. **`AccountProtectionService.ts`**: truy vấn sai cột `c.zalo_id` (đúng: `c.contact_id`), `accounts.display_name` (đúng: `accounts.full_name`), và dùng `HAVING` không có `GROUP BY`. **Đã sửa.**
4. **Schema `fb_threads` / `fb_messages`**: truy vấn sai `is_from_me` (đúng: `is_self`) và tên cột khác nhau — đã sửa ở `DatabaseService.hasIncomingReplySince`, `AIStaffQAService`, `TeamRoutingService`.
5. **`DatabaseService.claimAIFollowupStepAtomic()`**: cập nhật cột `updated_at` không tồn tại trên bảng `ai_followup_sequences`. **Đã sửa.**
6. **`ExternalCRMSyncService.ts`**: dùng `ON CONFLICT` theo 1 khóa duy nhất trên `crm_sync_links`, gây lỗi `UNIQUE constraint failed: crm_sync_links.provider, crm_sync_links.local_contact_id, crm_sync_links.owner_zalo_id` khi đồng bộ chéo. **Đã sửa cả nhánh `push` và `pull`** bằng cập nhật an toàn theo cả 2 khóa duy nhất.
7. **`db.run(...).lastInsertRowid` trả `undefined` → `0` (5 service production)**: `DatabaseService.run()` có kiểu trả về `void`, nhưng 5 service lại đọc `res?.lastInsertRowid` thay vì gọi `db.runInsert(...)`:
   - `src/services/ai/AIStaffQAService.ts` (`runDailyAudit` luôn trả `reports: []` trước đó!)
   - `src/services/crm/CampaignRevenueService.ts` (`recordOrderAndAttribute` luôn trả `id: 0`)
   - `src/services/team/TeamRoutingService.ts` (`saveRule` luôn trả `id: 0`)
   - `src/services/mobile/MobileRemoteService.ts` (`createUser` luôn trả `user: null`)
   - `src/services/facebook/FanpageAutoCommentService.ts` (`saveRule` luôn trả `null` khi tạo mới)
   **Đã sửa cả 5 nơi sang `db.runInsert(...)`.**
8. **Kiểm tra bổ sung sau rà soát của Codex:**
   - `.gitignore` dòng 18 bỏ qua `scripts/*` nên `scripts/test-zago15-all.cjs` bị ẩn khỏi git → đã thêm ngoại lệ `!scripts/test-zago15-all.cjs` ở dòng 21.
   - `ExternalCRMSyncService.ts` có URL suy đoán (`api.salemate.vn/v1/customers`, `gotek.asia/wp-json/zago/v1/crm/customers`) → đã xóa về `''`, thêm `validateLiveConfig()` và chuẩn hóa `pull` theo `fieldMap`.
   - `electron/ipc/database/databaseIpc.ts` chưa đóng/mở lại `DatabaseService` quanh restore/rollback thật → đã thêm `close()` + `finally { await reinitialize() }`.

---

## 5. Ràng buộc an toàn đã tuân thủ

- Không gửi tin nhắn Zalo / Facebook / Telegram thật.
- Không gọi SaleMate / GoTek CRM / Whisper / Vision / LLM production.
- Không mở mạng công khai hay bỏ qua kiểm tra IP/proxy header của Mobile Remote App.
- Không vượt quyền riêng tư danh sách thành viên nhóm Zalo.
- Không `git add .`, không commit, không `git push`, không `git tag`, không phát hành bản cập nhật trong đợt bàn giao này.
