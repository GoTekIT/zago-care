import React, { useEffect, useState } from 'react';
import { BugIcon, ChevronDownIcon, LightningIcon, LockIcon, SparklesIcon, TrashIcon} from '@/components/common/icons';
import { Button } from '@/components/ui';
import { SettingsPage } from '../settingsUi';
import { useUpdateStore } from '@/store/app/updateStore';
import ipc, { type UpdateSourceMode } from '@/lib/ipc';
import { tr } from '../../../../shared/i18n';

export interface VersionEntry {
  version: string;
  date: string;
  type: 'major' | 'minor' | 'patch' | 'hotfix';
  highlights?: string[];
  changes: {
    category: 'new' | 'improved' | 'fixed' | 'removed' | 'security';
    items: string[];
  }[];
}

// ─── Changelog data - add the new entry at the TOP of the array when there is an update ────────
export const CHANGELOG: VersionEntry[] = [
  {
    version: '2.2.12',
    date: '01/2027',
    type: 'minor',
    highlights: [
      tr('**Bộ nâng cấp ZAGO15 (15 tính năng AI · CRM · Vận hành đội ngũ · Di động LAN)**: AI nhận biết nhu cầu mua & phân loại Nóng/Ấm/Lạnh có khóa tay, AI chuyển thoại thành văn bản & đọc ảnh đơn hàng/hóa đơn (OCR) tạo đơn ERP, AI Follow-up an toàn kèm danh sách DNC, và AI Auto QA chấm điểm cả Zalo & Facebook.'),
      tr('**Đồng bộ khách 2 chiều SaleMate & GoTek CRM + Đo ROI chiến dịch + Chống trùng khách**: Hỗ trợ cấu hình Endpoint/API Key rõ ràng (mặc định Mock an toàn, xem trước Dry-run), khóa tài khoản phụ trách chính để tránh nhiều sale nhắn trùng, và quy đổi doanh thu/ROI về chiến dịch.'),
      tr('**Vận hành ổn định & Bảo mật**: Tự sao lưu & phục hồi SQLite có kiểm tra SHA-256/`PRAGMA integrity_check`/rollback, Dashboard tất cả tài khoản thời gian thực, tự chia khách cho Sales, cảnh báo sức khỏe tài khoản, và ứng dụng quản lý từ xa trên điện thoại (PWA chỉ chạy trong mạng LAN có Auth & RBAC).'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('**#1 Kiểm tra quyền & độ đầy đủ thành viên nhóm Zalo**: Hiển thị badge 4 trạng thái (`Đầy đủ`, `Thiếu dữ liệu`, `Giới hạn quyền Zalo`, `Lỗi truy vấn`) ngay trên header nhóm, lưu trạng thái trong SQLite (`zalo_group_roster_status`), tuyệt đối không vượt quyền riêng tư `lockViewMember`.'),
          tr('**#2 & #3 AI nhận biết nhu cầu mua & phân loại Nóng/Ấm/Lạnh**: Tự nhận diện ý định mua (`intent_category`, `intent_confidence`), bổ sung ngưỡng `warmThreshold` và nút khóa thủ công 1 chạm (`N/Ấ/L`, `tier_locked`) trên `KanbanPipelinePanel` cùng thẻ Khách hàng 360°.'),
          tr('**#4 Chống trùng khách đa tài khoản Zalo**: Bổ sung bảng khóa phụ trách chính (`crm_dedup_owners`), nút **Khóa** từng tài khoản trùng và bảng **Gỡ khóa** trong `GrowthAutomationPanel`.'),
          tr('**#5 Cảnh báo sức khỏe tài khoản & hạn mức gửi**: Giám sát chủ động mỗi 60 giây trên Zalo, Facebook (E2EE) và Telegram (`ops:healthUpdated`), hiển thị trạng thái listener, quota warm-up ngày, token gửi giờ và rate limit.'),
          tr('**#6 AI Follow-up an toàn (DNC & chống gửi trùng)**: Mở rộng nhận diện từ chối tiếng Việt (`OPT_OUT_PATTERNS`), khóa nguyên tử `claimAIFollowupStepAtomic`, kiểm tra phản hồi cả Zalo & Facebook, và bổ sung danh sách **DNC** có nút **Bỏ chặn** trong AI Hub.'),
          tr('**#7 Đồng bộ khách 2 chiều SaleMate CRM & GoTek CRM**: Tạo `ExternalCRMSyncService` & `ExternalCRMSyncPanel` hỗ trợ cấu hình rõ Endpoint/API Key (không dùng URL suy đoán, mặc định `mockMode: true`), bắt buộc bật **"Kích hoạt đồng bộ thật"**, ánh xạ trường, `Dry-run` và hàng đợi thử lại.'),
          tr('**#8 Đo hiệu quả chiến dịch tới doanh thu & ROI**: Tạo `CampaignRevenueService`, bảng `crm_orders`, quy đổi đơn hàng `last-touch` trong khung thời gian cấu hình và hiển thị doanh thu/ROI ngay trên `CampaignDetail`.'),
          tr('**#9 AI đánh giá chất lượng tư vấn (Auto QA)**: Hỗ trợ cả Zalo & Facebook (`fb_threads`/`fb_messages`), lưu rubric 4 tiêu chí theo từng hội thoại vào `ai_staff_qa_thread_reviews`.'),
          tr('**#10 Tự chia khách cho Sales**: Nâng cấp `TeamRoutingService` với rule ưu tiên theo kênh/từ khóa (`team_routing_rules`), cân bằng tải `least_loaded` / `round_robin`, SLA và chuyển giao hội thoại.'),
          tr('**#11 Tự sao lưu & phục hồi có kiểm tra**: Tạo `LocalBackupService` & `LocalBackupSection` sao lưu online SQLite kèm SHA-256, `PRAGMA integrity_check`, `dry-run`, tự đóng/mở lại DB khi phục hồi thực và hỗ trợ `rollback` 1 chạm.'),
          tr('**#12 Dashboard tất cả tài khoản thời gian thực**: Tạo `LiveDashboardService` & `RealtimeAccountsCommandCenter` gắn đầu trang Tổng quan.'),
          tr('**#13 AI chuyển thoại thành văn bản (Speech-to-Text)**: Tạo `AITranscriptionService` (OpenAI Whisper / Gemini + cache `message_transcriptions`) và nút **AI chuyển văn bản** ngay trên `VoiceBubble` (chỉ chạy khi bấm, không lag khi cuộn).'),
          tr('**#14 AI đọc ảnh đơn hàng / hóa đơn (OCR)**: Tạo `AIVisionService` (cache `message_vision_results`) và nút hover **AI đọc đơn / hóa đơn (OCR)** trên `MediaBubble` kèm nút **Tạo đơn ERP** 1 chạm.'),
          tr('**#15 Quản lý từ xa trên điện thoại (PWA LAN-only)**: Tạo `MobileRemoteService`, `/mobile`, API `/api/v1/mobile/*` và `MobileRemoteSettingsPanel` (mặc định tắt, 4 vai trò RBAC, bcrypt + JWT, thu hồi phiên tức thì, chặn proxy/tunnel ngoài).'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Bổ sung bộ kiểm thử tự động cô lập `scripts/test-zago15-all.cjs` (15/15 PASS, gồm kiểm thử HTTP 2 chiều loopback cho SaleMate/GoTek CRM và phục hồi thực + rollback DB tạm) cùng báo cáo `ZAGO15_STATUS.md`.'),
          tr('Cập nhật `.gitignore` thêm ngoại lệ `!scripts/test-zago15-all.cjs` để theo dõi trực tiếp bộ test ZAGO15.'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa lỗi `TeamRoutingService.listEmployees()` truy vấn sai cột `id`/`full_name` thay vì `employee_id`/`display_name`.'),
          tr('Sửa lỗi regex `\\b` ASCII sau ký tự tiếng Việt có dấu trong `AILeadScoringService` khiến các luật nhu cầu mua không khớp khoảng trắng.'),
          tr('Sửa lỗi SQL trong `AccountProtectionService` (`c.zalo_id`, `accounts.display_name`, và `HAVING` thiếu `GROUP BY`).'),
          tr('Sửa lỗi tên cột Facebook (`is_self` thay cho `is_from_me`) trong `DatabaseService.hasIncomingReplySince`, `AIStaffQAService`, và `TeamRoutingService`.'),
          tr('Sửa lỗi `DatabaseService.claimAIFollowupStepAtomic()` tham chiếu cột `updated_at` không tồn tại trên `ai_followup_sequences`.'),
          tr('Sửa lỗi `UNIQUE constraint` trên `crm_sync_links` trong `ExternalCRMSyncService` ở cả nhánh `push` và `pull`.'),
          tr('Sửa lỗi đọc `db.run(...).lastInsertRowid` trả `undefined` → `0` ở 5 service (`AIStaffQAService`, `CampaignRevenueService`, `TeamRoutingService`, `MobileRemoteService`, `FanpageAutoCommentService`), chuyển sang `db.runInsert(...)`.'),
        ],
      },
      {
        category: 'security',
        items: [
          tr('Ứng dụng di động từ xa (`/mobile`, `/api/v1/mobile/*`) mặc định tắt, chỉ chấp nhận kết nối trực tiếp LAN/loopback và từ chối mọi request có header proxy/tunnel (`X-Forwarded-For`, `CF-Connecting-IP`, `X-Real-IP`, `Forwarded`, `ngrok-trace-id`).'),
          tr('Đồng bộ CRM ngoài (`ExternalCRMSyncService`) mặc định chế độ `Mock`, bỏ toàn bộ URL suy đoán và bắt buộc cấu hình rõ URL + API Key + xác nhận bật đồng bộ thật trước khi gửi HTTP.'),
        ],
      },
    ],
  },
  {
    version: '2.2.11',
    date: '01/2027',
    type: 'minor',
    highlights: [
      tr('**Tối ưu chuyên sâu tốc độ xử lý & giảm giật lag toàn diện (Main Process · SQLite · Sync · UI)**: Bổ sung bộ đệm Prepared Statement LRU (`384` câu lệnh), gộp transaction cho 10 luồng ghi DB hàng loạt, chặn gọi giải mã Keychain/DPAPI trên từng tin nhắn Zalo đến và loại bỏ hoàn toàn các lần quét toàn bảng thừa mỗi khi khởi động.'),
      tr('**Gõ phím mượt, cuộn nhẹ, chuyển hội thoại tức thì**: Khắc phục tình trạng re-render kép trên từng phím bấm ở khung soạn thảo (`MessageInput`), chặn bão re-render toàn bộ 20–300 bong bóng tin nhắn khi có tin nhóm đến, gỡ bỏ độ trễ nhân tạo khi mở hội thoại và tách các module nặng (`Quill`, `AddAccountModal`, `MediaViewer`, `TelegramMiniApp`) ra khỏi bundle khởi động.'),
      tr('**Giảm mạnh tải đĩa & IPC nền trên tài khoản Telegram / Facebook / Zalo**: Chặn bão ghi SQLite lúc rảnh của Telegram Dialog Watch (~400–800 lượt ghi/phút), chỉ đẩy log qua IPC khi tab Logs đang mở (gom lô `150ms`), và bổ sung in-flight deduplication + cache ngắn hạn cho tầng `DataAccessor`.'),
    ],
    changes: [
      {
        category: 'improved',
        items: [
          tr('**SQLite & DatabaseService**: Thêm LRU prepared-statement cache (`384` entries) theo kết nối; gộp `conn().transaction(...)` cho 10 hàm ghi hàng loạt (`saveFriends`, `saveContactsBatch`, `saveFriendRequests`, `saveStickers`, `saveStickerPacks`, `saveFBThreads`, `deleteMessages`, `markMessageDeletedByAdmin`, `bulkReplaceLocalQuickMessages`, `cloneLocalQuickMessages`); thêm cache `getAccounts()` + `getAccountSend2MeId()` không giải mã OS và cache `fb_accounts.id → facebook_id`.'),
          tr('**Truy vấn hộp thư & Index**: Tối ưu `getContactsFilteredPlan` dùng trực tiếp index `idx_contacts_owner_others_time` và CTE phân trang trước khi tính `is_replied`; bổ sung composite index `idx_group_member_member(owner_zalo_id, member_id)`; gắn cờ chạy 1 lần cho các migration quét toàn bảng lúc khởi động; nâng thời gian giữ kết nối nóng `DbReadWorker` lên `120s` cùng true-LRU statement cache.'),
          tr('**EventBroadcaster & IPC nền**: Copy-on-write cho `sanitizeBigInt()` (0 cấp phát khi không có `BigInt`), throttle `broadcastTyping` (`1.5s`), gom lô `broadcastSeen` (`120ms`), kiểm tra ảnh bất đồng bộ (`validateImageFileAsync`), gom lô `log:entryBatch` (`150ms`) chỉ khi mở tab Logs, và đưa toàn bộ dịch vụ nền vào `whenStartupSettled(...)`.'),
          tr('**Đồng bộ Facebook, Telegram & Zalo**: Gộp transaction cho `persistBridgeMessages`, `persistGraphQLHistory`, `getForumTopicMessages`; bỏ ghi DB thừa khi dialog Telegram không đổi trạng thái; ngắt sớm quét avatar ghép nhóm khi đủ 2 ảnh; dedupe + cooldown `60s` cho `checkAndFetchUserInfo` Facebook; dọn sạch thư mục tạm đính kèm Zalo và instance cũ.'),
          tr('**Khung chat, gõ phím & danh sách hội thoại**: Tối ưu `MessageInput` (so sánh `Set` định dạng, debounce + dedupe gợi ý sticker `150ms`, thu hẹp `storeContact` bằng `useShallow`); chặn ghi đè `groupInfoCache` thừa khi tên/avatar thành viên nhóm không đổi; tối ưu O(1) append/update cho `chatStore`, `Map` O(1) cho `ConversationList`, thoát nhanh khi không có `@` và biên dịch sẵn regex emoji/link; dùng 1 `IntersectionObserver` + 1 `visibilitychange` chung cho video inline; thêm `content-visibility: auto` cho từng dòng tin nhắn và bỏ `backdrop-blur-sm` trong vùng cuộn.'),
          tr('**Tốc độ khởi động & chuyển hội thoại**: Tách `React.lazy` cho `QuickTaskFromMessages` (`TaskEditorDrawer` + `quill`), `AddAccountModal`, `MediaViewer`, `TelegramPostDiscussionHost`, `TelegramMiniAppHost`, `AccountInitPanel`, `OnboardingTourModal`, `SupportReportModal` (giảm trực tiếp ~270 KB JS + 23 KB CSS khỏi bundle mở app); bỏ chờ `pinsReady` và triple-`rAF` khi mở hội thoại; nạp song song hội thoại/flags đa tài khoản và dedupe các lệnh đọc metadata trùng trong `DataAccessor`.'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa lỗi `useChatEvents` đăng ký lại toàn bộ 14 IPC listener mỗi khi chuyển cuộc trò chuyện do dependency `[activeThreadId]` thừa.'),
          tr('Sửa lỗi migration đặt lại `is_cov_bot` / `has_main_app` về `NULL` chạy lặp lại trên mỗi lần khởi động làm Telegram phải quét lại toàn bộ bot/Mini App.'),
          tr('Vá rò rỉ bộ nhớ & dedup `queuedEventIds` trong `FacebookEventPipeline` khi huỷ sự kiện cũ hoặc tràn hàng đợi ưu tiên thấp.'),
        ],
      },
    ],
  },
  {
    version: '2.2.10',
    date: '01/2027',
    type: 'minor',
    highlights: [
      tr('**Quét lỗi chiến dịch & tự bỏ qua tài khoản Zalo bị khóa**: Thêm nút **"Quét lỗi & TK khóa"** giúp phát hiện sớm các tài khoản bị khóa/xoá/không tồn tại (`accountStatus > 0`, `isValid === 0` hoặc tên `Tài khoản bị khóa`), tự động bỏ qua trong hàng đợi (không tốn token, không làm dừng oan chiến dịch) và gắn nhãn phân loại lỗi rõ ràng (`TK bị khóa`, `Quá request`, `Chặn người lạ`, `Lỗi mạng`).'),
      tr('**Hiển thị đầy đủ "Có gì mới" giữa bản cũ và bản mới mỗi lần cập nhật**: Tự động xuất ghi chú tiếng Việt từ `ChangelogSettings` lên GitHub Releases trong CI và gộp toàn bộ thay đổi của mọi phiên bản bị bỏ qua (vd: `v2.2.6 → v2.2.10`) ngay trong hộp thoại cập nhật và màn hình sau khi cập nhật xong.'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Thêm bộ phân loại lỗi chiến dịch dùng chung (`src/shared/crm/campaignContactHealth.ts`) chia 5 nhóm: `TK bị khóa`, `Quá request`, `Chặn người lạ`, `Lỗi mạng`, `Lỗi khác`.'),
          tr('Thêm dịch vụ `scanZaloCampaignHealth` (`src/services/crm/zaloCampaignNameResolver.ts`) & IPC `crm:scanCampaignHealth` (hỗ trợ proxy nhân sự) quét DB cục bộ + `api.getMiniProfiles` theo lô 150 UID/lượt để giải tên và phát hiện tài khoản Zalo bị khóa.'),
          tr('Thêm nút **"Quét lỗi & TK khóa"**, nhãn màu trên từng dòng liên hệ, chip lọc nhanh theo loại lỗi và 3 nút thao tác 1 chạm: **Gửi lại lỗi tạm**, **Xoá TK khóa**, **Xoá chặn người lạ** trên `CampaignDetail.tsx`.'),
          tr('Thêm script không phụ thuộc `scripts/extract-release-notes.js` và gắn `body_path: release-notes.md` vào `.github/workflows/build-all.yml` để mọi bản phát hành mới tự động có ghi chú cập nhật tiếng Việt chi tiết trên GitHub Releases.'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('`CRMQueueService.ts` tự động bỏ qua tài khoản Zalo bị khóa ngay sau khi giải tên UID, hoàn token, bỏ qua thời gian chờ và không tính vào chuỗi lỗi liên tiếp / giới hạn mềm người lạ.'),
          tr('Nút **"Gửi lại lỗi"** và nút gửi lại từng dòng tự động loại trừ / ẩn đối với tài khoản bị khóa.'),
          tr('Hộp thoại cập nhật (`UpdateNotification.tsx`) mở rộng kích thước, sắp xếp ghi chú từ bản mới → cũ, hiển thị `v cũ → v mới`, cải thiện bộ chuyển Markdown → HTML và gộp toàn bộ phiên bản đã nhảy trong màn hình **"Cập nhật hoàn tất"**.'),
        ],
      },
    ],
  },
  {
    version: '2.2.9',
    date: '01/2027',
    type: 'minor',
    highlights: [
      tr('**Tự động lấy họ tên Zalo thật cho UID / thành viên nhóm trong chiến dịch**: Khi thêm thành viên nhóm hoặc dán danh sách UID vào chiến dịch, Zago Care tự tra DB cục bộ + gọi `getMiniProfiles` theo lô 150 ID/lượt và không bao giờ chèn mã UID thô vào `{name}`.'),
      tr('**Sửa lỗi `"Vượt quá số request cho phép"` & gửi ảnh thất bại**: Nhận diện đúng giới hạn tốc độ burst để tự giữ khách ở trạng thái chờ/tạm dừng an toàn thay vì đánh lỗi hàng loạt; tự chuyển đổi/nén ảnh `.heic`/`.bmp`/`.webp`/>8 MB về JPEG chuẩn Zalo kèm fallback tách ảnh+chữ và gửi từng ảnh.'),
      tr('**Hoàn thiện AI Follow-up theo ngữ cảnh tin nhắn thật (Zalo · Telegram · Facebook)**: AI đọc lịch sử chat thực tế (`messages` + `fb_messages`), điểm tiềm năng `crm_lead_scores` và kho tri thức trước khi gửi; thêm nút **"Quét hội thoại & Tạo lịch AI"** và **"Xem trước AI soạn"** ngay trong AI Hub.'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Tự động lấy họ tên & avatar Zalo (`src/services/crm/zaloCampaignNameResolver.ts`) qua `contacts`, `page_group_member` và API lô `getMiniProfiles` (150 ID/lượt) khi thêm liên hệ, bật chiến dịch hoặc bấm nút **"Lấy tên Zalo"** trên chi tiết chiến dịch.'),
          tr('Thêm nút **"Quét hội thoại & Tạo lịch AI"** và **"Xem trước AI soạn"** trong tab Follow-up 1-3-7-30 ngày của AI Hub (`ai:followup:scanEnroll`), tự động tìm các hội thoại 1-1 đã im lặng ở cả Zalo, Telegram và Facebook Messenger.'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa bộ phân loại giới hạn tốc độ (`platformRateLimit.ts`) nhận diện `"Vượt quá số request cho phép"`; trong `CRMQueueService.ts`, khi chạm giới hạn mà không có nick dự phòng, giữ liên hệ về `pending` + chờ 90s ở lần đầu và tự tạm dừng an toàn ở lần thứ 2 (không đốt danh sách liên hệ lỗi).'),
          tr('Sửa lỗi gửi ảnh (`zaloImagePrepare.ts`, `campaignBlockSender.ts`, `ZaloService.ts`): giải mã đường dẫn `local-media://`/`file://`/tương đối, tự chuyển đổi định dạng lỗi & nén ảnh > 8 MB về JPEG chuẩn bằng `nativeImage`, tự fallback `ảnh+chữ → chữ rồi ảnh` và `album → từng ảnh` khi Zalo từ chối.'),
          tr('Sửa lỗi SQL `no such column: c.zalo_id` trong `LarkAlertService.ts` (đổi sang `c.contact_id` và chuyển sang `queryAsync` không chặn luồng chính).'),
          tr('Nâng cấp `AIFollowupService.ts` đọc tin nhắn thật của Facebook (`fb_messages`), kết hợp `crm_lead_scores`, không đưa UID số thô vào prompt và kiểm tra khách từ chối nhận tin (opt-out) trước khi gửi cả lịch drip `CRMQueueService`.'),
        ],
      },
    ],
  },
  {
    version: '2.2.8',
    date: '12/2026',
    type: 'hotfix',
    highlights: [
      tr('**Sửa triệt để lỗi crash `SIGTRAP` / tràn RAM V8 (2 GB)**: Chặn đứt vòng lặp đệ quy vô hạn giữa `Logger` và `webContents.send("log:entry")` khi giao diện reload, ngủ dậy hoặc frame vừa bị thu hồi.'),
      tr('**Ngăn bão ghi đĩa & quá tải RAM trên máy 8 GB / ổ đĩa sắp đầy**: Phanh tốc độ lập chỉ mục tìm kiếm nền FTS5 (`messages_fts`), tự tạm dừng khi ổ đĩa trống < 10 GB và chủ động giải phóng bộ đệm RAM SQLite + Chromium sớm hơn ở ngưỡng 768 MB.'),
    ],
    changes: [
      {
        category: 'fixed',
        items: [
          tr('Thêm cờ chống đệ quy (`notifyingListener`) và bỏ qua các thông báo `Error sending from webFrameMain` / `Render frame was disposed` trong `Logger.ts` để triệt tiêu hoàn toàn crash `SIGTRAP` OOM (V8 Heap chạm 2.03 GB).'),
          tr('Bọc an toàn `safeSend` (`src/utils/electron/safeSend.ts`) cho toàn bộ lệnh gửi IPC main → renderer (`electron/main.ts`, `EventBroadcaster`, `realtimeUpdater`, `wakeRepaint`, `workspaceIpc`, `HttpConnectionManager`, `PaymentsTunnel`, `EnvironmentSetupService`, `CloudflareService`, `dbsync`, `memoryMonitor`) và đặt `rendererReportedReady = false` ngay khi `render-process-gone`.'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Phanh tốc độ `runMessageSearchBackfill` (FTS5) trên máy RAM ≤ 9 GB hoặc CSDL ≥ 1,5 GB (`span: 150`, `maxSpan: 400`, `pauseMs: 1.5s`), nhường khi `isBulkSyncActive()` và tự tạm dừng an toàn khi dung lượng ổ đĩa trống `< 10 GB`.'),
          tr('Chủ động gọi `PRAGMA shrink_memory` của SQLite và `app:trimMemory` của Chromium ở ngưỡng `768 MB` trên máy 8 GB RAM (thay vì `1.536 MB`) và ngay khi tiến trình con (`GPU` / `Network` / `Utility`) bị hệ điều hành thu hồi hoặc lỗi.'),
        ],
      },
    ],
  },
  {
    version: '2.2.7',
    date: '12/2026',
    type: 'hotfix',
    highlights: [
      tr('**Sửa triệt để lỗi đồng bộ Zalo từ điện thoại (Mobile Sync v2) bị dừng giữa chừng**: Sửa lỗi `waitForReadyApi` báo sẵn sàng giả khi WebSocket `listener.ws === null`, giảm lô đồng bộ xuống `12` hội thoại/lượt (tránh timeout trên tài khoản 3.000–6.500+ hội thoại), tăng tự phục hồi kết nối lên 5 lần (chờ 45s) + retry lỗi mạng/tải danh sách hội thoại, và đưa bước làm mới tên/avatar sang chạy nền không chặn hoàn tất đồng bộ.'),
      tr('**Giảm mạnh tình trạng load lag trên CSDL lớn (>4 GB, >1,6 triệu tin nhắn)**: Chuyển `db:getContacts` sang worker thread (`getContactsAsync`), chỉ tính trạng thái `is_replied` cho 250 hội thoại hoạt động mới nhất (giảm hàng chục lần thời gian tải), thêm debounce `180ms` + phân trang `LIMIT 250–500` khi lọc/tìm kiếm và tải danh sách tài khoản song song khi mở workspace.'),
    ],
    changes: [
      {
        category: 'fixed',
        items: [
          tr('Sửa lỗi `waitForReadyApi` trong `syncV2Stream.ts` hiểu nhầm `ws === null` là đã kết nối; tăng chờ kết nối lại từ 25s lên 45s (5 lần thử) và tự thử lại lỗi mạng tạm thời (`ECONNRESET`, `ETIMEDOUT`, `Failed to download sync data`).'),
          tr('Giảm lô đồng bộ Zalo từ `30` xuống `12` hội thoại/lượt, tăng thử lại mỗi lô lên 3 lần trước khi tách nhỏ (`12 → 6 → 3 → 1`) và thêm thử lại 3 lần ở bước lấy danh sách hội thoại.'),
          tr('`MobileSyncService.start()` tự chờ tối đa 4 giây khi WebSocket đang nối lại thay vì báo ngay *"Tài khoản không online"*.'),
          tr('Dừng ngay vòng làm mới profile khi Zalo trả lỗi giới hạn tốc độ (`vượt quá số request` / `429`), ưu tiên `getMiniProfiles` (150 ID/lượt) và nhường I/O khi đang đồng bộ.'),
          tr('Tự động nhận diện danh sách model ChatGPT / Codex khả dụng qua `backend-api/codex/models` (sửa lỗi HTTP 400 `model_not_found` & treo 90–196s) và gắn mã `429` cho lỗi hết hạn mức Gemini CLI (`Resource has been exhausted`) để tự động chuyển sang model dự phòng.'),
          tr('Sửa triệt để lỗi không tải được avatar cá nhân và avatar nhóm (Telegram & Zalo): tự động bảo vệ thư mục `_avatars` khi dọn dẹp bộ nhớ đệm, tự phục hồi các đường dẫn `local-media://` bị mất file khi kết nối Telegram, tự tải avatar thành viên cho ảnh ghép nhóm Telegram (collage), và bổ sung fallback `getMiniProfiles` / `getGroupInfo` khi tải/thử lại avatar Zalo.'),
          tr('Loại bỏ tình trạng treo luồng chính 42 giây khi khởi động: chuyển kiểm tra phiên bản Codex CLI sang bất đồng bộ, trì hoãn khởi tạo CRM/AI/Auto-learn cho tới khi UI ổn định (`whenStartupSettled`), bổ sung log phát hiện cửa sổ `unresponsive`/`responsive`, và giới hạn `repairTelegramLastMessagePreviews` cho 200 hội thoại hoạt động mới nhất.'),
          tr('Sửa lỗi vỡ/tràn thanh tab trên tài khoản Telegram bằng dải pill cuộn ngang riêng (`Tất cả · Cá nhân · Nhóm · Kênh · Bot`), sửa tooltip `"Ghim Telegram"` và chống hiển thị `Invalid Date` ở lịch sử/nhật ký AI & thảo luận Telegram.'),
          tr('Tối ưu sâu hiệu năng cho máy RAM 8 GB & CSDL lớn (>4 GB, 6 tài khoản): tự điều chỉnh `cache_size`/`mmap_size` SQLite theo RAM thực (tránh swap/page-fault 3–10s), giảm ngưỡng xả WAL nền (`4 MB / 3s`), chống bão `pts_gap` Telegram (gom 60s/kênh + tuần tự hóa đa tài khoản), tự đưa Gemini CLI lỗi thời vào tạm nghỉ 6 giờ & ưu tiên Codex CLI HTTPS, cô lập `ConversationList` chỉ lắng nghe tài khoản đang mở và không xả sớm hàng đợi catch-up trong `useZaloEvents`.'),
          tr('Tối ưu sâu vòng 2 triệt tiêu nghẽn nền & đơ giao diện: chặn gọi LLM nền `AILeadScoringService` trên tin catch-up/lịch sử/bot/tắt thông báo kèm cooldown 15 phút/khách & tối đa 1 lượt đồng thời (giãn cách 20s), hạ ưu tiên & giãn 10 phút phục hồi `pts_gap` cho kênh Telegram tắt thông báo/Lưu trữ không mở, cache 6 giờ & tuần tự hóa `reconcileTelegramDialogMembership` kèm nhường luồng mỗi 25 dialog, chuyển `db:getGroupMembers` sang worker thread (`getGroupMembersAsync`), chỉ chạy `triggerOfflineCatchUp` Zalo khi WebSocket đã mở & tra cứu reaction O(1), gom cập nhật badge bằng `queueBadgeRefresh` và tránh kết nối trùng Zalo khi khởi động.'),
          tr('Tối ưu sâu vòng 3 loại bỏ giật chu kỳ 45 giây: tuần tự hóa `refreshRecentChannelDialogWatch` giữa các tài khoản Telegram, hạ giới hạn & giãn chu kỳ quét trên máy RAM thấp (60 dialog / 120s Tất cả / 300s Khác), hạ ưu tiên & không làm mới UI khi kênh Khác/tắt thông báo đổi trạng thái nền, giãn tải lại danh bạ Telegram không mở trong `useZaloEvents` (90s), chuyển quét `pickStaleZaloProfiles` sang worker bất đồng bộ kèm cache 12 giờ bền vững.'),
          tr('Sửa lỗi crash TopBar (`Rendered more hooks than during the previous render`) trong `MobileSyncButton.tsx` khi chuyển qua lại giữa tài khoản Zalo/Telegram, và chuyển `ensureFaststart` (`ffmpeg`) xử lý video MP4 Telegram từ `spawnSync` chặn luồng chính (tới 11,7s) sang `spawn` bất đồng bộ có timeout an toàn.'),
        ],
      },
      {
        category: 'new',
        items: [
          tr('Trung tâm Tiến trình Đồng bộ Realtime (`SyncStatusCenter`) trên TopBar: hiển thị trực quan trạng thái, phần trăm, bước đang chạy, tên hội thoại hiện tại, số tin mới, thời gian đã chạy và lỗi chi tiết cho từng tài khoản Zalo / Telegram / Facebook; kèm nút `"Đồng bộ tất cả"` và `"Thử lại"`.'),
          tr('Tự động đồng bộ tin nhắn mới khi mở app cho Zalo (kích hoạt `requestOldMessages` + lắng nghe `old_messages` cả cá nhân và nhóm, không cần xác nhận trên điện thoại) song song với Telegram 4 bước và Facebook auto catch-up.'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Chuyển `db:getContacts` sang chạy bất đồng bộ trên read worker (`getContactsAsync`), không còn chặn luồng chính Electron.'),
          tr('Tối ưu `replyState.ts` và `getContactsPlan` (CTE `ROW_NUMBER()` giới hạn `is_replied` cho 250 hội thoại mới nhất, bỏ qua hoàn toàn các liên hệ chưa có lịch sử chat).'),
          tr('Thêm debounce `180ms` và phân trang `LIMIT 250–500` cho bộ lọc/tìm kiếm trong `ConversationList.tsx`, tránh giật lag khi gõ tìm kiếm.'),
          tr('Tải danh bạ các tài khoản song song bằng `Promise.all` khi khởi tạo/chuyển workspace nội bộ.'),
          tr('Tăng tốc vượt trội Đồng bộ Zalo từ điện thoại (Sync v2 Turbo): gộp lô thích ứng AIMD tự tăng từ 12 lên tối đa 28 hội thoại/lượt khi mạng ổn định (tự hạ nửa khi gián đoạn), lưu mốc watermark từng hội thoại để bỏ qua hội thoại đã đủ tin & chỉ tải delta phần mới, gộp ghi SQLite theo lô 400 tin (yield 4ms), tăng giải mã `decryptGlobalID` song song lên 6 luồng, và tự động tạm nhường tiến trình nền Telegram trong lúc Zalo đang đồng bộ.'),
        ],
      },
    ],
  },
  {
    version: '2.2.6',
    date: '12/2026',
    type: 'minor',
    highlights: [
      tr('**Cài mới & Cập nhật kèm Điều khoản Zago Care + Tự động cài đặt Node.js LTS (có hỏi chấp nhận rõ ràng)**: Trình cài Windows (NSIS) hiển thị Điều khoản sử dụng & Chính sách bảo mật Zago Care (GoTek). Khi mở app lần đầu hoặc sau cập nhật, hộp thoại thiết lập kiểm tra sẵn SQLite, Facebook E2EE Bridge & Node.js LTS — chỉ tự động tải/cài Node.js chính chủ (`winget`/`.msi` trên Windows, Homebrew/`.pkg` trên macOS) khi người dùng đồng ý.'),
      tr('**Tối ưu khởi động, cuộn nhóm đông & tải lại lịch sử Telegram**: Trì hoãn tải màn hình phụ, không chờ Keychain trên hồ sơ macOS mới, đồng bộ lịch sử Telegram theo trang có tạm dừng/tiếp tục và gom tải avatar theo tài khoản.'),
      tr('**Nâng cấp đồng bộ nhóm Zalo & API GoTek 1.2.3**: Lưu nhóm theo lô, tái sử dụng hồ sơ thành viên, lấy SĐT theo chỉ mục tài khoản + ID, dựng ảo danh sách nhóm đông và xử lý giới hạn thời gian / `Retry-After` với GoTek API.'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Hiển thị Điều khoản sử dụng & Chính sách bảo mật Zago Care (GoTek) ngay trong trình cài đặt Windows (NSIS) và hộp thoại xác nhận khi mở ứng dụng lần đầu / sau cập nhật.'),
          tr('Tự động kiểm tra môi trường hỗ trợ (SQLite, Facebook E2EE Bridge, Node.js LTS & npm) và hỏi người dùng chấp nhận tự động cài đặt **Node.js LTS** chính chủ (`winget`/`.msi` trên Windows, Homebrew/`.pkg` trên macOS) để bật đầy đủ Google Gemini CLI, Claude CLI & tiện ích mở rộng.'),
          tr('Bổ sung nút **Kiểm tra môi trường (Node.js) & Điều khoản** ngay tại Cài đặt → Giới thiệu → Tổng quan để mở lại bất cứ lúc nào.'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Mở và cuộn danh sách thành viên Zalo nhẹ hơn. Ảnh đại diện được tải theo vùng hiển thị.'),
          tr('Đồng bộ nhóm Zalo theo lô và dùng lại hồ sơ thành viên xuất hiện trong nhiều nhóm trong cùng lượt.'),
          tr('Telegram cá nhân hỗ trợ tải lịch sử theo lô, tạm dừng và tiếp tục từ phần đã lưu.'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Danh sách thành viên lấy số điện thoại đã lưu theo đúng tài khoản và liên hệ.'),
          tr('API GoTek báo thời gian chờ khi đang bận. Ứng dụng báo lỗi khi mất phản hồi sau khi đã gửi yêu cầu.'),
          tr('Không gian làm việc mới trên macOS mở mà không yêu cầu Keychain để di chuyển các phiên chưa tồn tại.'),
        ],
      },
    ],
  },
  {
    version: '2.2.5',
    date: '12/2026',
    type: 'hotfix',
    highlights: [
      tr('**Đăng nhập ChatGPT 1 chạm KHÔNG cần cài Node.js/npm trên mọi máy nhân sự Windows & macOS**: Tích hợp sẵn luồng OAuth PKCE chính chủ OpenAI & gọi trực tiếp HTTPS ngay bên trong Zago Care — nhân sự chỉ cần bấm "Đăng nhập ChatGPT" mà không bao giờ báo lỗi "Máy chưa có Node.js/npm".'),
      tr('**Sửa toàn bộ lỗi log & giật lag trên máy nhân sự Windows**: Vá lỗi SQL `no such column: is_active` trên bảng `fb_accounts`, chặn spam `zalo:getUserInfo` khi Zalo báo *"Vượt quá số request cho phép"* (tự nghỉ 90 giây + cache 10 phút + gộp request trùng), tự động dự phòng API Tracking sang WP REST khi gặp 404, và chia nhỏ giao dịch ghi tin Telegram mỗi 25 tin để không nghẽn luồng chính 11–14 giây trên ổ đĩa Windows.'),
      tr('**Bổ sung nhận diện thương hiệu đơn vị phát triển GoTek & chuẩn hoá toàn bộ icon bằng thư viện Lucide**: Hiển thị logo chính thức của **GoTek** (`gotek.asia`) tại TopBar, Cài đặt, Giới thiệu, Chính sách, Hỗ trợ và Hướng dẫn người mới; thay thế các icon SVG vẽ tay ở thanh trên, thanh bên và các khung AI bằng thư viện `lucide-react` đồng bộ, sắc nét trên cả chế độ Sáng/Tối.'),
    ],
    changes: [
      {
        category: 'improved',
        items: [
          tr('**Nhận diện đơn vị phát triển GoTek (`gotek.asia`)**: Bổ sung component `GoTekBrandBadge` dùng logo màu chính thức của GoTek hiển thị hài hoà trên cả giao diện Sáng & Tối tại TopBar, thanh bên Cài đặt, trang Tổng quan, Liên hệ & Hỗ trợ, Chính sách, Báo lỗi và Hướng dẫn bắt đầu nhanh.'),
          tr('**Đồng bộ hoá hệ thống icon bằng thư viện `lucide-react`**: Thay thế các SVG vẽ tay tại TopBar, Sidebar, AccountPanel, nút Đồng bộ Điện thoại / Facebook và các khung AI (`AIQuickPanel`, `AIAssistantDetailPage`, `PromptWizardModal`) sang thư viện icon chuẩn, không ảnh hưởng bất kỳ luồng backend nào.'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('**Bỏ hoàn toàn yêu cầu Node.js/npm khi đăng nhập tài khoản ChatGPT**: Zago Care tích hợp sẵn máy chủ OAuth PKCE nội bộ (`http://localhost:1455/auth/callback`) và bộ gọi API ChatGPT trực tiếp qua HTTPS có tự động làm mới `refresh_token`, chạy mượt trên mọi máy nhân sự không cài Node.js.'),
          tr('**Sửa lỗi lặp SQL `no such column: is_active` trên `fb_accounts`**: Sửa truy vấn nhận diện tài khoản Facebook trong `AILearningService` dùng đúng cột `status`.'),
          tr('**Chặn spam `zalo:getUserInfo` & reaction sender gây lỗi *"Vượt quá số request cho phép"***: Thêm bộ cache 10 phút, gộp request trùng đang chạy và tự động tạm nghỉ 90 giây cho tài khoản khi Zalo giới hạn tốc độ.'),
          tr('**Sửa lỗi `TrackingService` HTTP 404**: Tự động chuyển dự phòng sang endpoint WordPress REST `/wp-json/gotek/v1/tracking/page` khi đường dẫn `/api/tracking/page` trả 404.'),
          tr('**Giảm mạnh tình trạng chặn luồng chính & ghi dồn DB chậm trên Windows**: Chia nhỏ giao dịch ghi lịch sử Telegram (`persistTelegramHistoryMessages`) tối đa 25 tin/lô kèm nhường luồng chính sau mỗi lô để giao diện luôn phản hồi mượt ngay cả khi đồng bộ siêu nhóm lớn.'),
        ],
      },
    ],
  },
  {
    version: '2.2.4',
    date: '12/2026',
    type: 'hotfix',
    highlights: [
      tr('**Sửa triệt để lỗi treo cứng / loading mãi không thao tác được & crash trên CSDL lớn (>3 GB, >4 triệu tin nhắn)**: Khắc phục nguyên nhân gốc khiến luồng chính Electron bị kẹt cứng khi tải dữ liệu và lập chỉ mục tìm kiếm FTS5 (`>45 giây` giảm xuống **`<2 ms`**).'),
      tr('**Tối ưu toàn diện các tác vụ nền (AI Tự học · Storage Optimizer · Khách hàng 360° · AI QA · Lead Pipeline)**: Chuyển toàn bộ truy vấn nền sang chỉ mục chuẩn `contacts` / `idx_messages_thread_cursor`, không còn quét toàn bảng `messages` trên luồng chính; tự nhường CPU khi app đang khởi động hoặc đồng bộ dữ liệu.'),
      tr('**Sửa lỗi Telegram bị thiếu tin nhắn cá nhân nhiều ngày gần đây & Tối ưu đồng bộ mọi nền tảng**: Bộ đồng bộ nền Telegram (`channelDialogWatch`) nay quét đầy đủ **cả hội thoại 1:1 cá nhân & nhóm thường** (không chỉ kênh `-100`), tự phát hiện khoảng trống tin nhắn (12 ngày gần đây...) và kéo bù tới 200 tin mới nhất kèm tự làm mới giao diện ngay lập tức.'),
      tr('**AI Tự học cân bằng trên TẤT CẢ các nền tảng**: AI học đồng đều Zalo, Telegram (ưu tiên hội thoại 1:1 & nhóm thực tế) và Facebook Cá nhân E2EE / Fanpage trong mỗi chu kỳ, không bị một kênh nhiều tin chiếm hết lượt.'),
      tr('**Bảng Kanban gửi về Lark nay hỏi rõ gửi đến tài khoản / nhóm Lark nào (Chống gửi spam cho quản lý)**: Gỡ bỏ webhook mặc định cứng, tắt gửi tự động mặc định trên máy nhân sự và mở hộp thoại chọn/quản lý danh sách tài khoản/nhóm Lark nhận trước khi gửi.'),
      tr('**Tự động chờ kết nối lại khi Đồng bộ Zalo bị ngắt giữa chừng & Giảm lag mạnh khi chạy nhiều tài khoản cùng lúc**: Mobile Sync v2 tự chờ tối đa 25 giây khi WebSocket Zalo chập chờn và tiếp tục ngay lô đang dở; loại bỏ truy vấn SQLite đồng bộ trên từng tin nhắn nhóm ở luồng nền và tắt render ngầm khi đóng AI Hub giúp chạy 6+ tài khoản mượt mà.'),
    ],
    changes: [
      {
        category: 'fixed',
        items: [
          tr('**Sửa lỗi Đồng bộ Zalo dừng giữa chừng báo "Tài khoản chưa kết nối xong"**: `syncV2Stream` không còn coi ngắt kết nối WebSocket tạm thời là lỗi dừng hẳn — tự động lấy lại kết nối mới nhất, chờ tối đa 25 giây và tiếp tục đồng bộ tiếp các lô còn lại mà không mất tiến độ.'),
          tr('**Giảm mạnh độ lag khi chạy nhiều tài khoản (Zalo + Telegram + Facebook cùng lúc)**: Cache cấu hình trong RAM và lọc `O(1)` ngay đầu hook `event:message` cho `AIFollowupService`, `AIAutoReplyService`, `TeamRoutingService`, `AILeadScoringService` (0 truy vấn SQLite trên tin nhắn siêu nhóm); gỡ `console.log` luồng nóng, tắt listener `GlobalAICopilotDrawer` khi đang đóng và gom lô nền 220ms/6ms mượt 60 FPS.'),
          tr('**Sửa lỗi Telegram cá nhân bị thiếu toàn bộ tin nhắn 12 ngày gần đây**: Bỏ bộ lọc bỏ qua hội thoại không phải `-100` trong `channelDialogWatch`, nâng giới hạn quét lên 200 hội thoại/lượt để siêu nhóm không đẩy mất chat 1:1, và tự động kéo bù 2 đợt tin mới nhất khi `topMessage` lớn hơn mốc lưu cục bộ.'),
          tr('**Sửa lỗi bảng Kanban tự gửi spam về Lark quản lý khi nhân sự dùng app**: Xoá Webhook URL cứng mặc định trong `LarkAlertService`, mặc định tắt tự động bắn thẻ Khách Nóng/KPI cuối ngày, và bổ sung hộp thoại **"Gửi bảng Kanban về tài khoản / nhóm Lark nào?"** cho phép chọn hoặc thêm đúng người/nhóm nhận.'),
          tr('**Sửa lỗi kẹt cứng >45 giây từ FTS5 Search Backfill (`mode: gap`)**: Chuyển truy vấn kiểm tra dòng dư/thiếu từ bảng ảo `messages_fts` (gây full-scan toàn bộ 4+ triệu tin) sang bảng chỉ mục chuẩn `messages_fts_docsize(id)` — nhanh hơn hàng chục nghìn lần (`<2 ms`), giảm lô mỗi bước xuống tối đa 2.500 dòng và tự nghỉ khi máy bận.'),
          tr('**Sửa lỗi AI Tự học ngầm làm đơ giao diện sau khi mở app**: Thay vì quét 3.500 tin ngẫu nhiên mỗi tài khoản từ bảng `messages` gây kẹt đĩa, chuyển sang lấy hội thoại hoạt động trực tiếp từ bảng `contacts` & `fb_threads` (`<2 ms`), dùng đúng chỉ mục `(owner_zalo_id, thread_id, timestamp DESC, msg_id DESC)`, chờ ứng dụng ổn định xong mới chạy và nhường luồng sau từng hội thoại.'),
          tr('**Sửa lỗi treo ứng dụng khi mở Cài đặt → Lưu trữ (Storage Optimizer)**: Chuyển quét thư mục ảnh/video cache sang bất đồng bộ hoàn toàn (`fs.promises` + nhường event-loop) và loại bỏ truy vấn JOIN toàn bảng `messages` × `contacts`.'),
          tr('**Tăng tốc 100× khi bấm chuyển hội thoại (Khách hàng 360° & AI Gợi ý)**: Bổ sung chỉ mục nhẹ trên bảng `contacts` (`idx_contacts_owner_time`, `idx_contacts_phone`), lọc trực tiếp các dòng có SĐT (`<3 ms` thay vì `360 ms`) và debounce 300ms khi bấm chuyển nhanh giữa nhiều hội thoại.'),
          tr('**Loại bỏ các truy vấn full-scan còn sót lại** ở AI Lead Pipeline (`rescanRecentConversations`), AI Phân tích vận hành (`analyzeOperations`), AI Follow-up và AI Auto QA Nhân sự.'),
        ],
      },
    ],
  },
  {
    version: '2.2.3',
    date: '12/2026',
    type: 'minor',
    highlights: [
      tr('**Sửa mã OTP Telegram 6 số & Mặc định tắt thông báo mọi hội thoại đã tắt (Zalo / Telegram / Facebook)**: Cho phép nhập đầy đủ mã OTP Telegram 5–8 chữ số; đồng bộ đầy đủ cờ tắt thông báo (`silent` / `muteUntil` trên Telegram & `getMute` trên Zalo) để hội thoại đã tắt thông báo luôn im lặng mặc định.'),
      tr('**Nhóm 1 — Đa kênh chuyên sâu**: **Facebook Fanpage Auto-Comment** (tự bắt SĐT/từ khóa → ẩn bình luận chống cướp khách + tự nhắn Messenger + đẩy Pipeline Nóng), **Hồ sơ Khách hàng 360° xuyên kênh** (tự liên kết Zalo ↔ Facebook ↔ Telegram theo SĐT ngay bên cạnh khung chat), và **Telegram nâng cao** (tách riêng `Cá nhân` / `Nhóm` / `Kênh` / `Bot`).'),
      tr('**Nhóm 2 — AI Vận hành Thực chiến**: **AI Trực ca 3 chế độ** (Copilot trong giờ · Chống bỏ sót SLA sau X phút · Trực ca Ngoài giờ 21h–08h), **AI Tóm tắt Hội thoại dài 1 chạm & Tự bóc tách Đơn hàng** (tạo Task ERP & Pipeline Nóng trong 1 giây), và **AI Chấm điểm Chất lượng CSKH Nhân sự (Auto QA + Lark Bot)**.'),
      tr('**Nhóm 3 — Hệ thống Nặng & Quản trị Đa tài khoản**: **Bộ Dọn dẹp & Nén DB Thông minh (Storage Optimizer)** giải phóng hàng GB media cache mục Khác/cũ >30 ngày mà giữ nguyên 100% lịch sử chữ, **Team Routing Round-Robin & SLA tự chuyển khách**, và **Radar Sức khỏe Toàn bộ Tài khoản**.'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('**CRM → Vận hành Pro**: Trung tâm điều phối gồm Fanpage Auto-Comment (ẩn comment + auto-inbox + Pipeline Nóng), Team Routing Round-Robin & SLA chống rớt khách, Storage Optimizer và Radar Sức khỏe Toàn bộ Tài khoản.'),
          tr('**Khung chat → Thông tin hội thoại**: Bổ sung thẻ **AI Tóm tắt & Bóc tách Đơn hàng (1 chạm)** (tự trích xuất Tên · SĐT · Địa chỉ · Sản phẩm · Tổng tiền → tạo Task ERP & Pipeline Nóng) và thẻ **Khách hàng 360° xuyên kênh** (tự liên kết Zalo ↔ Facebook ↔ Telegram trùng SĐT).'),
          tr('**Zago AI Hub → Trực ca & Auto QA**: Bổ sung **AI Trực ca 3 chế độ** (Trong giờ / Chống bỏ sót X phút / Ngoài giờ) áp dụng cho Zalo, Facebook & Telegram, cùng **AI Auto QA Nhân sự** chấm điểm 0–100 và gửi báo cáo về Lark Bot.'),
          tr('**Telegram nâng cao**: Tách riêng đầy đủ 4 tab **Cá nhân**, **Nhóm**, **Kênh (Channel)** và **Bot** ngay trên thanh lọc hội thoại Telegram.'),
          tr('**Cài đặt → Lưu trữ**: Tích hợp trực tiếp **Storage Optimizer** (phân tích dung lượng DB/WAL/Media cache, dọn cache mục Khác & media cũ >30/60/90 ngày giữ nguyên 100% lịch sử chữ) và **Radar Sức khỏe Tài khoản**.'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa lỗi ô nhập mã OTP đăng nhập Telegram bị giới hạn 5 chữ số — mở lên 5–8 chữ số để đăng nhập mượt các tài khoản nhận mã OTP 6 số.'),
          tr('Sửa lỗi hội thoại đã tắt thông báo trên Telegram (`silent` / `muteUntil`) hoặc Zalo (`getMute`) vẫn phát chuông/thông báo; đảm bảo tất cả hội thoại đã tắt thông báo luôn im lặng mặc định ở mọi kênh.'),
        ],
      },
    ],
  },
  {
    version: '2.2.2',
    date: '12/2026',
    type: 'patch',
    highlights: [
      tr('**Phân loại chuẩn Zalo PC (Ưu tiên / Khác) & Telegram (Cá nhân / Nhóm)**: Mục **Khác** trên Zalo chỉ chứa đúng các hội thoại bạn đã ẩn vào Khác trên Zalo (tin từ người lạ luôn ở **Ưu tiên**); trên **Telegram** bổ sung tab **Cá nhân** & **Nhóm** tách biệt hoàn toàn.'),
      tr('**Facebook Cá nhân & Fanpage hỗ trợ tin nhắn mã hoá E2EE**: Bổ sung tab **Kết nối Fanpage** (tự quét danh sách Fanpage từ tài khoản Facebook cá nhân hoặc nhập Page ID + Cookie `i_user`), hỗ trợ đầy đủ Messenger & cầu nối mã hoá E2EE cho cả Facebook cá nhân lẫn Fanpage.'),
      tr('**AI Tự học đa luồng (8 luồng) áp dụng cho TẤT CẢ các kênh + Log & Quota Giờ/Tuần**: AI tự động học ngầm xuyên suốt **Zalo, Telegram, Facebook Cá nhân (E2EE) & Fanpage**, hiển thị **Log trực tiếp AI đang học hội thoại nào, tiến độ %, số Token còn lại và Quota theo Giờ (1H) / Ngày (24H) / Tuần (7 ngày) / Tháng**.'),
      tr('**Tăng tốc vượt trội đồng bộ >100.000 tin nhắn & tối ưu SQLite chống lag**: Tạm tắt trigger FTS5 khi nạp hàng loạt (nhanh hơn 5–10 lần, tự lập chỉ mục ngầm phần tin mới), pipeline tải song song giải mã (`100 ID × 6 luồng`) & ghi từng lát 500 tin (~5ms), tối ưu mượt mà ngay cả khi chạy nhiều tài khoản cùng lúc.'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Thêm tab **Ưu tiên** | **Khác** chuẩn Zalo PC (tin người lạ luôn ở Ưu tiên, đồng bộ 2 chiều `getArchivedChatList` / `updateArchivedChatList`) và thêm tab **Cá nhân** | **Nhóm** cho **Telegram** (cùng bộ lọc nhanh Cá nhân / Nhóm trong menu `⋮`).'),
          tr('Bổ sung **Kết nối Facebook Fanpage** trong cửa sổ Thêm tài khoản (`Facebook Cá nhân / Fanpage · E2EE`): tự quét Fanpage quản trị từ tài khoản cá nhân hoặc kết nối qua Page ID / Cookie `i_user`, giữ nguyên cookie `i_user` cho cầu nối E2EE/LightSpeed.'),
          tr('Bổ sung **Quota AI theo Giờ (1H) & Tuần (7 ngày)**, hiển thị rõ **Số Token còn lại**, giờ reset quota và **Lịch sử Log trực tiếp AI đang học hội thoại nào / tiến độ %** trong Zago AI Hub.'),
          tr('Mở rộng **AI Tự học đa luồng (8 luồng song song)** cho toàn bộ kênh **Zalo, Telegram, Facebook Cá nhân E2EE & Fanpage** (đọc cả bảng `messages` lẫn `fb_messages`, tách biệt tri thức theo từng kênh).'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Tối ưu pipeline đồng bộ Mobile Sync v2: lô 30 hội thoại, giải mã `decryptGlobalID` song song 6 luồng × 100 ID, vừa tải từ điện thoại vừa giải mã & ghi SQLite song song.'),
          tr('Tăng tốc SQLite cho CSDL nhiều GB (>1 triệu tin): tạm tắt trigger FTS5 khi sync hàng loạt + lập chỉ mục bù phần tin mới, cache Prepared Statement trên cả luồng chính lẫn read worker, `cache_size` 128 MB / `mmap_size` 512 MB và chỉ mục `idx_contacts_owner_others_time`.'),
          tr('Tối ưu cho nhiều tài khoản & tin nhắn dội liên tục: bỏ tự tải ảnh/video nền cho nhóm tắt tiếng hoặc mục Khác, gom render nền 100ms, hoàn thiện đồng bộ bộ thư viện icon `lucide-react`.'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa triệt để lỗi nhận nhầm hội thoại sang mục **Khác** và lỗi các nhóm đã ẩn ở Khác trên Zalo vẫn nhảy vào **Ưu tiên**; đảm bảo tin nhắn từ **người lạ** luôn hiển thị ở **Ưu tiên**.'),
          tr('Sửa lỗi AI chưa tự quét được tin nhắn Facebook nằm trong `fb_messages` (bao gồm tin E2EE và Fanpage).'),
          tr('Sửa lỗi đơ giao diện khi đồng bộ hơn 100.000 tin nhắn nhờ chia nhỏ giao dịch 500 tin kết hợp nhả event loop chuẩn.'),
        ],
      },
    ],
  },
  {
    version: '2.2.1',
    date: '12/2026',
    type: 'patch',
    highlights: [
      tr('**Tách riêng hoàn toàn "Đăng nhập Tài khoản AI" & "Kết nối API Key"**: Giao diện AI Hub chia rõ 3 tab độc lập (`Đăng nhập Tài khoản AI`, `Kết nối API Key (Riêng)`, `AI Tự học & Lịch sử Log`) — không mở WebView, không trộn lẫn nút API Key.'),
      tr('**Tự nhận diện tài khoản AI sẵn có ngay khi mở app**: Tự động nhận diện tài khoản **ChatGPT**, **Google Gemini**, **Claude** đã đăng nhập trên máy, tự cài công cụ chính chủ nếu máy chưa có và mở thẳng trình duyệt thật (OAuth) để đăng nhập 1 chạm.'),
      tr('**Hết đơ ứng dụng & sửa triệt để lỗi đăng nhập AI**: Loại bỏ tình trạng đóng băng luồng chính do vòng lặp tự học AI và lời gọi đồng bộ, sửa lỗi mở nhầm `http://localhost:1455/ Not Found` khi đăng nhập ChatGPT và lỗi `Invalid Date` trên thanh trạng thái.'),
    ],
    changes: [
      {
        category: 'improved',
        items: [
          tr('Tách riêng 4 thẻ đăng nhập tài khoản gốc qua trình duyệt thật (**Tài khoản ChatGPT**, **Tài khoản Google Gemini**, **Tài khoản Claude**, **OpenRouter Google/Email**) khỏi khu vực nhập API Key.'),
          tr('Tự động đồng bộ & kích hoạt tài khoản AI sẵn có khi khởi động Zago Care, đồng thời tự chạy tiến trình AI tự học ngầm mượt mà (<1 giây/chu kỳ).'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa lỗi mở nhầm `http://localhost:1455/ Not Found` thay vì trang xác thực chính `https://auth.openai.com/...` khi bấm đăng nhập ChatGPT.'),
          tr('Sửa lỗi luồng đăng nhập **Google Gemini** (`--skip-trust`, `GOOGLE_GENAI_USE_GCA=true`, tự xác nhận `[Y/n]` mở trình duyệt và tự phát hiện `oauth_creds.json`).'),
          tr('Sửa vòng lặp quét tài khoản vô hạn, bỏ toàn bộ `execFileSync` chặn luồng chính, chặn vòng lặp tự học AI khi không còn hội thoại chờ và sửa hiển thị `Invalid Date`.'),
        ],
      },
    ],
  },
  {
    version: '2.2.0',
    date: '12/2026',
    type: 'minor',
    highlights: [
      tr('**Bộ tính năng AI Chốt đơn & Pipeline Kanban (CRM → Pipeline AI)**: AI tự động chấm điểm khách **Nóng / Ấm / Lạnh** theo thời gian thực, tự gắn nhãn tín hiệu mua hàng, bắn cảnh báo Khách Nóng tức thì về **Lark Bot** kèm câu gợi ý chốt sale, bảng **Kanban 6 giai đoạn kéo-thả** tính tổng giá trị deal, và **Radar Anti-Drop** nhắc khách bị bỏ quên + tổng kết KPI cuối ngày về Lark.'),
      tr('**Bộ Bảo vệ Tài khoản & Quy mô Chiến dịch (CRM → Bảo vệ & GoTek)**: Chế độ **Nuôi nick & Làm ấm tài khoản** tăng dần hạn mức theo tuần (20→40→70→120 tin/ngày) trong giờ hành chính, **Luân phiên đa tài khoản Round-Robin & Tự chuyển dự phòng**, **Chống nhắn trùng khách giữa các nhân sự** (cục bộ + đồng bộ đa máy qua `gotek.asia`), và **AI Smart Spin** cá nhân hoá văn phong tự nhiên cho từng người nhận.'),
      tr('**Đồng bộ Form Website `gotek.asia` → Tự nhắn Zalo chào khách trong 30 giây**: Cơ chế dự phòng 3 lớp (`/api/*` → `/wp-json/zago/v1/*` → cục bộ) kèm WordPress Plugin `gotek-zago-api` v1.2.0 tự bắt Contact Form 7 / Elementor Pro, tự tìm Zalo theo SĐT, gửi lời chào, đẩy vào Pipeline Nóng, lên lịch Follow-up 1–3–7–30 và báo Lark Bot.'),
      tr('**Thay thế 100% icon sang bộ thư viện `lucide-react`** chuẩn đồng nhất toàn ứng dụng (loại bỏ hoàn toàn SVG vẽ tay rời rạc).'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Thêm tab **CRM → Pipeline AI**: Bảng Kanban kéo-thả 6 cột (`Khách mới` → `Đang tư vấn` → `Đã gửi báo giá` → `Chờ ký / Chốt` → `Đã chốt đơn` → `Chưa phù hợp`), chấm điểm AI Lead Scoring realtime, cảnh báo Khách Nóng Lark Bot, Radar Anti-Drop và nút gửi Báo cáo tổng kết cuối ngày.'),
          tr('Thêm tab **CRM → Bảo vệ & GoTek**: Cấu hình Nuôi nick từng tài khoản, Pool tài khoản dự phòng Round-Robin, bật/tắt AI Smart Spin chiến dịch, Quét & Chống nhắn trùng khách giữa các tài khoản, và cấu hình/test luồng Form Website `gotek.asia` → Zalo 30 giây.'),
          tr('Thêm REST Webhook `POST /api/v1/webhooks/gotek-lead` và nâng cấp WordPress Plugin `gotek-zago-api.zip` v1.2.0 + Node.js `server.mjs` hỗ trợ đồng bộ Lead, Pipeline và Chống trùng đa máy không xung đột.'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Thay thế toàn bộ icon (kể cả biểu tượng AI & nền tảng) trong `icons.tsx` sang thư viện chuẩn `lucide-react`.'),
          tr('Tích hợp trực tiếp Nuôi nick, Tự chuyển tài khoản dự phòng, Chống nhắn trùng và AI Smart Spin vào hàng đợi gửi chiến dịch `CRMQueueService`.'),
        ],
      },
    ],
  },
  {
    version: '2.1.12',
    date: '12/2026',
    type: 'minor',
    highlights: [
      tr('**Làm mới hoàn toàn luồng Đăng nhập AI 1 chạm**: xoá bỏ giao diện WebView/Cookie rườm rà hay lỗi Cloudflare, thay bằng 4 thẻ đăng nhập trực tiếp (**ChatGPT/Codex**, **Google Gemini miễn phí**, **Claude**, **OpenRouter Google/Email OAuth PKCE**) + ô dán API Key tự nhận diện hãng & test trực tiếp.'),
      tr('**Thanh trạng thái & Lịch sử log tiến trình AI học realtime**: luôn hiển thị rõ AI đang hoạt động với model nào, nút **Test AI ngay**, lịch sử log từng lượt tự học (Zalo / Facebook / Telegram tách biệt) và nâng phạm vi tự động học ngầm lên **50.000 tin nhắn / tài khoản** không cần hỏi ý kiến.'),
      tr('**Sửa dứt điểm Đồng bộ tin nhắn từ điện thoại (Cách mới)**: tự động nhận diện hàm cấp phát bộ nhớ `libzproto` WASM mới nhất của Zalo Web — khắc phục lỗi `libzproto crashed: unreachable`.'),
      tr('**Nâng cấp toàn bộ hệ thống icon sang thư viện `lucide-react`** sắc nét, đồng bộ trên toàn ứng dụng.'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Bổ sung đăng nhập 1 chạm **OpenRouter OAuth PKCE** qua trình duyệt thật (không copy-paste, không bị chặn Cloudflare/Google).'),
          tr('Bổ sung đăng nhập trực tiếp 1 chạm cho **ChatGPT (Codex)** & **Claude** qua trình duyệt, tự xoá phiên cũ khi đăng nhập lại.'),
          tr('Bổ sung thanh trạng thái AI realtime, nút **Test AI ngay** và bảng **Lịch sử log tiến trình AI học** trong tab AI Tự học & Đề xuất.'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa lỗi **Đồng bộ tin nhắn từ điện thoại (Cách mới)** bị `libzproto crashed: unreachable` do Zalo Web đảo thứ tự export allocator trong WASM mới.'),
          tr('Sửa lỗi **ChatGPT / Codex** trả JSON lỗi thô khi hết hạn token, chống đụng độ refresh token bằng hàng đợi tuần tự và ép kết nối trực tiếp OpenAI (`-c model_provider=openai`) tránh xung đột proxy cục bộ.'),
          tr('Sửa lỗi danh mục model cũ tự đổi `gemini-2.5-flash` / `gpt-4o-mini` sang tên model không tồn tại và loại bỏ các bản `web_*` cũ khỏi chuỗi Model Backup.'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Thay thế toàn bộ icon giao diện sang bộ thư viện `lucide-react` chuẩn đồng nhất.'),
          tr('Mở rộng động cơ AI tự học ngầm lên 50.000 tin nhắn/tài khoản và 200 lượt quét nối tiếp tự động cho đến 100%.'),
        ],
      },
    ],
  },
  {
    version: '2.1.11',
    date: '12/2026',
    type: 'patch',
    highlights: [
      tr('Khôi phục hoàn toàn tính năng **Quét thành viên nhóm ẩn Zalo**: ưu tiên máy chủ `https://gotek.asia`, tự động dự phòng sang máy chủ quét nhóm ẩn chuyên dụng khi `gotek.asia` chưa bật Node.js (chỉ chạy khi người dùng đồng ý), đồng thời vẫn giữ 100% Tracking & Kho nhóm tại `gotek.asia`.'),
    ],
    changes: [
      {
        category: 'fixed',
        items: [
          tr('Sửa lỗi nhóm Zalo ẩn thành viên chỉ hiện 2 người (Phó nhóm + tài khoản của bạn) khi bấm `Tải thông tin thành viên` hoặc quét trong tab `Quét thành viên`.'),
        ],
      },
    ],
  },
  {
    version: '2.1.10',
    date: '12/2026',
    type: 'patch',
    highlights: [
      tr('Chuyển hoàn toàn 100% API quét nhóm & kho nhóm chia sẻ sang **https://gotek.asia** (xoá sạch mọi đường dẫn `deplaoapp.com` trong toàn bộ phần mềm).'),
      tr('Tự động quét thành viên nhóm Zalo cục bộ qua phiên đăng nhập trên máy nếu máy chủ `gotek.asia/api/scan/group` chưa triển khai — đảm bảo tính năng luôn hoạt động mượt mà.'),
    ],
    changes: [
      {
        category: 'improved',
        items: [
          tr('Cập nhật `backendService` trỏ về `https://gotek.asia` kèm cơ chế fallback quét thành viên nhóm cục bộ qua `ipc.zalo`.'),
          tr('Đóng gói sẵn thư mục `gotek-backend/` (Node.js server + WordPress plugin cho `gotek.asia`) để triển khai đầy đủ 4 API Tracking, Quét nhóm & Kho nhóm.'),
        ],
      },
    ],
  },
  {
    version: '2.1.9',
    date: '12/2026',
    type: 'minor',
    highlights: [
      tr('Chuyển đổi toàn bộ hệ thống liên kết, trang sản phẩm, thẻ đơn POS và `TrackingService` sang **https://gotek.asia** (thương hiệu GoTek / Zago Care).'),
      tr('Bỏ hẳn khung đăng nhập AI nhúng WebView (nguyên nhân gây lỗi chặn Google/Cloudflare) — tập trung đăng nhập nhanh qua **API Key**, **CLI chính chủ bằng mã code (Codex / Claude / Gemini)** và trình duyệt thật.'),
      tr('Cập nhật biến xưng hô trong Chiến dịch gửi tin hàng loạt: `{gender}` / `{anh_chi}` tự động điền **Anh / Chị / Anh/Chị** thay vì Nam/Nữ giúp nhắn khách tự nhiên hơn.'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Biến xưng hô `{gender}` và `{anh_chi}` trong trình soạn chiến dịch CRM: tự đổi Nam → `Anh`, Nữ → `Chị`, chưa rõ → `Anh/Chị`.'),
          tr('`TrackingService` phiên bản GoTek gửi thống kê kích hoạt về `https://gotek.asia/api/tracking/page` (hỗ trợ cấu hình URL tuỳ chỉnh qua `gotek_tracking_url`).'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Gỡ bỏ hoàn toàn khung `<webview>` nhúng khi đăng nhập AI; thay bằng luồng **API Key (15s)**, **CLI nhập mã thiết bị (Device Code)** và **Mở trình duyệt máy + Dán Cookie**.'),
          tr('Sửa lỗi `Cannot close a closed AudioContext` trong thông báo nhắc việc.'),
        ],
      },
    ],
  },
  {
    version: '2.1.8',
    date: '12/2026',
    type: 'patch',
    highlights: [
      tr('Sửa dứt điểm lỗi **Đồng bộ lịch sử tin nhắn từ điện thoại (Cách mới / Sync v2)** bị lỗi `libzproto unknown import wbg.__wbindgen_error_new` do Zalo vừa cập nhật bản WebAssembly mới.'),
      tr('Tự động chuyển mượt sang **Codex / Claude / Gemini CLI** chính chủ khi tài khoản Web gặp Cloudflare xác minh, giúp AI hoạt động ổn định và đếm Token realtime.'),
    ],
    changes: [
      {
        category: 'fixed',
        items: [
          tr('Bổ sung bộ nạp tương thích `zprotoCompat` hỗ trợ `wbg.__wbindgen_error_new` và các hàm wasm-bindgen mới cho cả luồng Streaming Sync v2 lẫn `zca-js` `syncMessages` trên Windows và macOS.'),
          tr('Tự động phát hiện CLI chính chủ đã đăng nhập trên máy làm nguồn dự phòng mượt khi phiên ChatGPT/Claude Web tạm nghỉ do Cloudflare.'),
        ],
      },
    ],
  },
  {
    version: '2.1.7',
    date: '12/2026',
    type: 'minor',
    highlights: [
      tr('Thêm tab **Tiến trình & Kết nối AI (Live)** trong AI Hub: theo dõi trực tiếp mọi luồng AI đang chạy (gọi model, failover, tự học tin nhắn, Follow-up) và nút **Ping thử tất cả kết nối AI** (API Key / CLI / Web).'),
      tr('Sửa dứt điểm lỗi trống khung **Cách 2: CLI (Codex / Claude / Gemini)** và lỗi chọn ChatGPT nhưng báo nhầm "Chưa đăng nhập Google Gemini" (lọc bỏ model chưa đăng nhập khỏi chuỗi failover).'),
      tr('Nâng cấp bộ tự học tin nhắn realtime: gom nhiều bong bóng liên tiếp thành 1 lượt hội thoại, mở rộng lookback 48 giờ và tự học cả các câu hỏi tư vấn tiếng Việt không có dấu `?`.'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Dịch vụ giám sát tiến trình AI thời gian thực (`AIActivityService`) phát sự kiện `ai:activityLog` trực tiếp lên giao diện.'),
          tr('Công cụ kiểm tra sức khoẻ kết nối toàn bộ model (`ai:healthCheckAll`) kiểm tra sống từng API Key, CLI chính chủ và phiên Web kèm độ trễ (ms) và nút kích hoạt nhanh.'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa đường dẫn import `AICliService` trong `aiAssistantIpc.ts` giúp hiển thị đầy đủ Codex CLI / Claude Code / Gemini CLI ở Cách 2.'),
          tr('Không còn chuyển failover sang model `web_*` hoặc `cli_*` chưa đăng nhập và hiển thị chính xác nguyên nhân lỗi của model chính.'),
          tr('Sửa bộ tự học tin nhắn (`AILearningService`) bị lọc quá chặt và mở rộng tự học realtime kèm thông báo sự kiện `ai:learningUpdated`.'),
        ],
      },
    ],
  },
  {
    version: '2.1.6',
    date: '12/2026',
    type: 'patch',
    highlights: [
      tr('Sửa lỗi không thể đăng nhập tài khoản AI Google Gemini, Claude, ChatGPT, Codex trong khung nhúng (gỡ bỏ chuỗi `Electron/` khỏi User-Agent và bật popup Google OAuth).'),
      tr('Thêm nút 1-click "Lấy Key Gemini miễn phí (15s)" mở thẳng Google AI Studio + mặc định model `gemini-2.5-flash` giúp kết nối AI chỉ trong 15 giây.'),
      tr('Tự động bảo vệ nick Zalo khi dính giới hạn mềm tin nhắn người lạ (3 liên hệ liên tiếp báo "Không thể nhận tin nhắn từ bạn.") → tự tạm dừng 30 phút & tự chuyển sang gửi lời mời kết bạn ở chế độ Hỗn hợp.'),
    ],
    changes: [
      {
        category: 'fixed',
        items: [
          tr('Cấu hình chuẩn Chrome User-Agent & `allowpopups` cho tất cả partition `persist:ai-web-*` (Gemini / Claude / ChatGPT / Codex) để Google OAuth không còn chặn đăng nhập.'),
          tr('Cập nhật model mặc định API sang `gemini-2.5-flash`, `gpt-4o-mini`, `claude-sonnet-4-20250514`, `deepseek-chat` kèm nút mở trang lấy Key 1-click.'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Bổ sung cơ chế phát hiện sớm giới hạn mềm người lạ Zalo (`Không thể nhận tin nhắn từ bạn.` × 3 liên tiếp) giúp dừng chiến dịch kịp thời thay vì bắn lỗi hàng loạt.'),
          tr('Mở rộng fallback chế độ Hỗn hợp (`isMixedFallbackError`) để tự động gửi lời mời kết bạn khi khách không nhận tin từ người lạ.'),
        ],
      },
    ],
  },
  {
    version: '2.1.5',
    date: '12/2026',
    type: 'minor',
    highlights: [
      tr('Tích hợp AI qua CLI chính chủ (Codex CLI / Claude Code / Gemini CLI — đăng nhập bằng mã thiết bị) & API Key trực tiếp, tránh hoàn toàn lỗi Cloudflare và đồng bộ số Token tiêu thụ + chuyển đổi Model Backup tự động realtime.'),
      tr('Học ngầm đa luồng tốc độ cao (40 hội thoại/lượt × 4 luồng), chỉ học tài khoản đang đăng nhập, tách biệt hoàn toàn dữ liệu Zalo / Facebook / Telegram và từng khách hàng — không lẫn dữ liệu và không đơ giao diện.'),
      tr('Đồng bộ tin nhắn Cookie đa máy không sót tin nhắn (xoá cache REST tức thì, bộ đệm 15.000 sự kiện, tự đối soát nền) & Follow-up 1-3-7-30 ngày realtime theo tên khách thật.'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Tích hợp **Local AI CLI** (Codex CLI, Claude Code CLI, Gemini CLI): hỗ trợ lấy mã đăng nhập thiết bị (Device Code) mở trên trình duyệt thật, không dính Cloudflare, tự đếm Token realtime.'),
          tr('Bổ sung đầy đủ **Logo hãng AI** (OpenAI, Claude, Gemini, Codex, DeepSeek, OpenRouter) và **Logo nền tảng** (Zalo, Facebook, Telegram) bằng SVG sắc nét xuyên suốt AI Hub, thay toàn bộ emoji thô.'),
          tr('Tab **Token & Hạn mức** theo dõi lượng Token Prompt/Completion tách biệt theo nền tảng + cấu hình tự động chuyển sang Model AI Backup khi chạm hạn mức hoặc lỗi 429/402.'),
          tr('Phân tích tiến độ khách đang tìm hiểu bước mấy (Bước 1/5 → 5/5) + 3 gợi ý trả lời cá nhân hoá theo đúng tên từng khách hàng.'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Tắt hoàn toàn việc tự mở cửa sổ Console F12 (DevTools) khi khởi động ứng dụng bản đóng gói.'),
          tr('Sửa lỗi sót tin nhắn khi dùng **Cookie đa máy**: xoá `restApiCache` ngay khi có tin mới trên máy chính, tăng EventBuffer lên 15.000, thêm cửa sổ bù 60 giây và tự đối soát nền mỗi 30 giây / khi mở lại cửa sổ.'),
          tr('Sửa lỗi đơ giao diện khi mở AI Hub trên DB lớn, sửa lỗi lẫn dữ liệu khách hàng khác trong gợi ý RAG và thay thế `{name}` thành tên thật của khách trong chuỗi Follow-up 1-3-7-30 realtime.'),
        ],
      },
    ],
  },
  {
    version: '2.1.4',
    date: '12/2026',
    type: 'minor',
    highlights: [
      tr('Chống crash toàn hệ thống: sửa lỗi SQLite sai tên bảng (`crm_send_logs` → `crm_send_log`), tự giải phóng cửa sổ ẩn AI Web sau 3 phút tránh tràn RAM/OOM, chặn mở cửa sổ ẩn tự động khi lướt chat, khôi phục renderer bằng hộp thoại thay vì tắt app đột ngột, và bọc ErrorBoundary cho toàn bộ thanh công cụ & AI Hub.'),
      tr('Tiến trình AI Follow-up 1 · 3 · 7 · 30 ngày theo ngữ cảnh chăm sóc khách hàng: AI tự đọc lịch sử hội thoại, nhãn CRM, ghi chú và Kho tri thức trước từng mốc (Ngày 1 hỏi thăm, Ngày 3 trao giá trị, Ngày 7 đề xuất phương án tối ưu, Ngày 30 chăm sóc dài hạn) — tự dừng khi khách đã trả lời hoặc từ chối.'),
      tr('Chuẩn hoá toàn bộ bộ thư viện icon SVG sắc nét đồng nhất (thay thế emoji rời rạc) & bổ sung Hướng dẫn sử dụng tương tác cho người mới có nút "Bỏ qua" và mở lại bất cứ lúc nào trên thanh tiêu đề.'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Tiến trình AI Follow-up chăm sóc khách hàng 1 - 3 - 7 - 30 ngày theo ngữ cảnh: kích hoạt 1 chạm ngay trên thanh "AI Ngữ cảnh" trong khung Chat, bật trực tiếp trong Chiến dịch CRM, hoặc quản lý tập trung tại tab "Follow-up 1-3-7-30" trong Zago AI Hub (xem trước mẫu AI, gửi ngay, hoặc huỷ từng mốc).'),
          tr('Hướng dẫn sử dụng tương tác 6 bước cho người mới (`OnboardingTourModal`): tự hiện lần đầu mở app, có nút "Bỏ qua hướng dẫn" & "Không tự động hiện lại", hỗ trợ nhảy nhanh tới từng tính năng và mở lại bất cứ lúc nào qua nút "Hướng dẫn" trên thanh tiêu đề.'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa lỗi SQLite `no such table: crm_send_logs` khi kiểm tra chống gửi trùng chiến dịch và tổng hợp KPI Lark hằng ngày (đổi chuẩn về bảng `crm_send_log`), đồng thời bảo vệ các lệnh `runInsert`/`runChanges` khi DB đang đóng hoặc chuyển workspace.'),
          tr('Khắc phục triệt để nguy cơ crash/OOM do cửa sổ ẩn AI Web Login (Claude/Gemini/Codex/ChatGPT): thêm cơ chế tự giải phóng sau 3 phút không dùng, giới hạn timeout `executeJavaScript`, bắt sự kiện `render-process-gone` riêng trên từng cửa sổ AI, và không tự mở cửa sổ ẩn khi chuyển hội thoại.'),
          tr('Cải thiện khôi phục `render-process-gone` theo cửa sổ trượt 5 phút kèm hộp thoại "Tải lại giao diện" thay vì thoát ứng dụng đột ngột; dọn sạch toàn bộ scheduler & cửa sổ ẩn khi tắt app; ghi đầy đủ lỗi `uncaughtException`/`unhandledRejection` vào Cài đặt → Nhật ký.'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Chuẩn hoá bộ thư viện icon SVG (`icons.tsx`) và thay thế toàn bộ emoji rời rạc trong giao diện Chat, AI Hub, Đăng nhập AI, Chiến dịch, Giới hạn nền tảng, Lark Bot, Chia sẻ Cookie và Thông báo cập nhật.'),
          tr('Bọc `RenderErrorBoundary` riêng cho `TopBar`, `GlobalAICopilotDrawer`, `ChatContextCoachBar`, `UpdateNotification` và `OnboardingTourModal` để lỗi cục bộ không bao giờ làm trắng màn hình ứng dụng.'),
        ],
      },
    ],
  },
  {
    version: '2.1.3',
    date: '12/2026',
    type: 'minor',
    highlights: [
      tr('🧠 Tự động phân tích ngữ cảnh & Huấn luyện nhân sự ngay trên khung chat: thanh "✨ AI Ngữ cảnh" tự đọc 15 tin gần nhất + hồ sơ CRM + nhãn + ghi chú + chiến dịch vừa gửi + Kho tri thức để báo Ý định, Giai đoạn chốt đơn, Cảm xúc, Lời khuyên cho nhân sự và 3 câu trả lời gợi ý (bấm chọn sẽ tự dạy lại AI).'),
      tr('🔐 Nâng cấp AI Web Login (Claude / Gemini / Codex / ChatGPT): truyền đúng model đã chọn, tối ưu đường gọi trực tiếp cho Claude + cơ chế nhập liệu ổn định cho ProseMirror/Quill, bổ sung nút "🧪 Thử" để kiểm tra kết nối sống ngay trên từng thẻ tài khoản.'),
      tr('📈 AI Tự học đa kênh (Zalo + Facebook + Telegram) & Tab "📈 Phân tích & Huấn luyện Nhân sự" trong Zago AI Hub: tổng hợp số liệu 7 ngày, khách quá hạn SLA, lỗi chiến dịch và đưa ra danh sách việc cần làm ngay + gợi ý huấn luyện đội Sale/CSKH.'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Thanh "✨ AI Ngữ cảnh" (Auto: Bật/Tắt) ngay trên ô nhập tin nhắn chat: tự động phân tích ngữ cảnh mỗi khi mở hội thoại hoặc có tin mới từ khách, hiển thị Ý định, Giai đoạn, Cảm xúc, Lời khuyên cho nhân sự, Gợi ý nhãn và 3 mẫu câu trả lời sát ngữ cảnh.'),
          tr('Nút "🧪 Thử" (Test live) trên từng thẻ đăng nhập tài khoản AI (Claude / Gemini / Codex / ChatGPT) để xác nhận phản hồi thực tế + độ trễ (ms) ngay lập tức.'),
          tr('Tab "📈 Phân tích & Huấn luyện Nhân sự" ngay trong Zago AI Hub (trên thanh tiêu đề mọi màn hình): AI tự phân tích hiệu suất 7 ngày, điểm mạnh, điểm nghẽn, gợi ý tối ưu kịch bản và việc ưu tiên làm ngay cho đội ngũ.'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('AI Web Login nay chọn đúng model (`?model=` cho ChatGPT/Codex, API đồng nguồn cho Claude kèm DOM fallback, và cơ chế `execCommand(insertText)` cho ProseMirror/Quill trên ChatGPT/Claude/Gemini).'),
          tr('Mở rộng AI Tự học ngầm sang cả kênh Facebook (`fb:onMessage`) bên cạnh Zalo/Telegram, và tự ghi nhận phản hồi khi nhân sự chọn gợi ý AI.'),
        ],
      },
    ],
  },
  {
    version: '2.1.2',
    date: '12/2026',
    type: 'minor',
    highlights: [
      tr('⚡ Reset giới hạn & Tiếp tục ngay (không cần chờ hết giờ / hết ngày): bổ sung nút "⚡ Reset giới hạn & Tiếp tục ngay", "⏭ Bỏ qua & Tiếp tục" và "🔁 Gửi lại lỗi" ngay tại bảng Giới hạn, thanh Queue và chi tiết Chiến dịch.'),
      tr('🛡️ Sửa nhận nhầm lỗi riêng tư người nhận ("người này chặn không nhận tin từ người lạ") thành giới hạn toàn tài khoản đến 00:00 — nay không còn khóa nhầm cả tài khoản.'),
      tr('✨ Zago AI Hub toàn hệ thống (Claude / Gemini / Codex / ChatGPT Login + API Model): nút "✨ AI Hub" luôn hiển thị trên thanh tiêu đề ở mọi màn hình, bổ sung đăng nhập OpenAI Codex & kết nối nhanh API Model, cùng nút "✨ AI Viết 3 biến thể" ngay trong trình soạn Chiến dịch CRM.'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Nút "⚡ Reset giới hạn & Tiếp tục ngay" tại tab Giới hạn, thanh Queue và Chiến dịch: hồi đầy ngay 60/60 lượt/giờ, xoá cooldown tài khoản/nick luân phiên, bỏ qua giới hạn ngày hôm nay và chạy tiếp chiến dịch lập tức không cần chờ.'),
          tr('Nút "⏭ Bỏ qua / Reset" cho từng dòng giới hạn và nút "🔁 Gửi lại lỗi" (cả chiến dịch hoặc từng liên hệ lỗi riêng lẻ) để đưa khách bị lỗi vào hàng chờ gửi lại ngay.'),
          tr('Bổ sung đăng nhập tài khoản OpenAI Codex (chatgpt.com/codex) bên cạnh Claude, Google Gemini, ChatGPT và form kết nối nhanh API Model (OpenAI / Codex / Claude / Gemini / DeepSeek / OpenRouter).'),
          tr('Bổ sung nút "✨ AI Hub" ngay trên thanh tiêu đề (TopBar) để dùng AI đa năng + RAG Kho tri thức + AI Tự học từ mọi màn hình (Dashboard, Chat, CRM, Báo cáo, ERP, Cài đặt), không còn chỉ gói gọn trong Cài đặt.'),
          tr('Tích hợp nút "✨ AI Viết 3 biến thể" trực tiếp trong hộp thoại Tạo/Sửa Chiến dịch CRM để AI tự viết 3 mẫu tin Zalo chống spam và gợi ý tin nhắn Follow-up 24h.'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Phân biệt rõ lỗi người nhận chặn người lạ riêng lẻ ("người này chặn không nhận tin từ người lạ" / "User không hợp lệ") với giới hạn gửi tin người lạ toàn tài khoản của Zalo, tránh khóa nhầm hạn mức đến nửa đêm.'),
        ],
      },
    ],
  },
  {
    version: '2.1.1',
    date: '12/2026',
    type: 'patch',
    highlights: [
      tr('🔇 Sửa dứt điểm lỗi popup "CẢNH BÁO — Tài khoản ... bị ngắt kết nối" cứ hiện liên tục rồi tự kết nối lại khi Zalo đổi cổng WebSocket, chập chờn mạng hoặc đánh thức máy.'),
    ],
    changes: [
      {
        category: 'fixed',
        items: [
          tr('Khi Zalo tự nối lại ngầm (WebSocket đóng tạm thời / `DuplicateConnection` lần 1 / `scheduleReconnect`), hệ thống chuyển trạng thái yên lặng (`reconnecting`) thay vì bật popup cảnh báo liên tục.'),
          tr('Bổ sung thời gian ân hạn 15 giây + giãn cách 5 phút/tài khoản cho thông báo mất kết nối ở UI (nếu tự kết nối lại trong 15 giây sẽ tự hủy thông báo, không còn làm phiền), đồng thời không hiện cảnh báo khi ngắt kết nối thủ công.'),
          tr('Tăng cửa sổ phát hiện xung đột phiên `DuplicateConnection (3000)` lên 10 phút để chặn vòng lặp đá nhau với Zalo PC/Web, và tránh gửi cảnh báo Lark giả khi app đang tự nối lại ngầm.'),
        ],
      },
    ],
  },
  {
    version: '2.1.0',
    date: '12/2026',
    type: 'minor',
    highlights: [
      tr('🚀 Nhóm 1 — Tối ưu Chiến dịch Zalo: Lọc & Kiểm tra SĐT trước khi gửi (cache UID 7 ngày + chống gửi trùng theo ngày), Luân phiên nhiều nick Zalo & tự đổi nick dự phòng khi chạm giới hạn, Warm-up nuôi nick tăng dần mỗi ngày, và Tự động Follow-up Drip (tự hủy nếu khách đã trả lời).'),
      tr('👥 Nhóm 2 — Đội Sale 10 Máy Realtime & Lark SLA/KPI: Hiển thị trạng thái realtime "Sale đang xem / đang nhập..." chống trả lời đè, tự động chia hội thoại Round-Robin cho nhân sự online, và Lark Bot tự động cảnh báo SLA quá hạn, mất kết nối Zalo, chạm giới hạn nền tảng & gửi báo cáo KPI cuối ngày.'),
      tr('🧠 Nhóm 3 — AI Web Login (Claude / ChatGPT / Gemini), RAG Kho tri thức & AI Tự học vận hành: Đăng nhập trực tiếp tài khoản Claude, ChatGPT, Gemini không cần API key và tự nhận diện model; AI RAG gợi ý câu trả lời ngay ô chat; AI tự học từ cách nhân viên trả lời & tự đề xuất tạo nhanh Tin nhắn nhanh, Nhãn, SOP, Mẫu chiến dịch; cộng thêm Mẫu chiến dịch tái sử dụng & xuất/nhập JSON.'),
      tr('🔔 Thông báo cập nhật thông minh: Hiển thị đầy đủ ghi chú tính năng mới khi có bản cập nhật và tự động hiện bảng "Có gì mới" ngay sau khi cập nhật hoàn tất.'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Lọc & Kiểm tra SĐT trước khi gửi chiến dịch (TargetSelector): kiểm tra tài khoản Zalo hàng loạt có cache UID 7 ngày, lọc bỏ số đã gửi trong 3/7/14/30 ngày gần đây, tự dừng an toàn khi chạm giới hạn Zalo, và nút 1-click "Chỉ giữ SĐT hợp lệ".'),
          tr('Luân phiên nhiều tài khoản Zalo (Multi-Account Rotation & Failover): chọn nhiều nick dự phòng cho 1 chiến dịch; khi 1 nick chạm giới hạn, tự chuyển liên hệ về hàng chờ để nick khỏe còn lại gửi tiếp.'),
          tr('Warm-up tăng dần & Auto Follow-up Drip: đặt giới hạn ngày đầu + mức tăng mỗi ngày để nuôi nick an toàn; tự lên lịch nhắn nhắc lại sau 2–72 giờ và tự bỏ qua nếu khách đã phản hồi.'),
          tr('Cộng tác đội Sale 10 máy realtime: thanh trạng thái live trên đầu khung chat báo "👁 Đang xem" / "⌨️ Đang nhập...", gán người phụ trách & tự động phân bổ hội thoại mới theo vòng tròn Round-Robin.'),
          tr('Lark Bot SLA & KPI Monitor (Cài đặt → Thông báo): tự động cảnh báo khi khách chờ quá N phút chưa có người trả lời, báo ngay khi Zalo ngắt kết nối/xung đột phiên hoặc chạm giới hạn, và gửi báo cáo tổng hợp KPI cuối ngày + nút gửi ngay.'),
          tr('Đăng nhập tài khoản AI Web (Claude, ChatGPT, Google Gemini) không cần API key: đăng nhập qua cửa sổ trình duyệt tích hợp, tự nhận diện danh sách model khả dụng theo gói tài khoản và đồng bộ 1 bấm thành Trợ lý AI dùng toàn app.'),
          tr('AI RAG Copilot & Kho tri thức nội bộ + AI Tự học vận hành: nút "✨ AI Gợi ý (RAG)" và "🧠 AI Học hội thoại" ngay tại ô chat; tự học Q&A từ cách nhân sự trả lời thật, chỉnh sửa bản nháp AI để AI ngày càng thông minh, và tự đề xuất/tạo 1 bấm Tin nhắn nhanh, Nhãn phân loại, Tài liệu SOP và Mẫu chiến dịch.'),
          tr('Thư viện Mẫu chiến dịch & Sao lưu JSON: lưu cấu hình chiến dịch làm mẫu dùng lại, xuất/nhập bộ mẫu bằng file JSON giữa các máy/team.'),
          tr('Thông báo cập nhật bổ sung ghi chú chi tiết trước khi tải & tự động hiển thị popup "Đã cập nhật thành công — Có gì mới?" ngay khi mở app sau khi nâng cấp.'),
        ],
      },
    ],
  },
  {
    version: '2.0.10',
    date: '12/2026',
    type: 'patch',
    highlights: [
      tr('📞 Sửa dứt điểm lỗi "Tham số không hợp lệ" khi chạy chiến dịch Zalo gửi tới SĐT chưa có tiền tố phone: (như 0906..., +84..., 84...) — tự động tra UID Zalo trước khi gửi, kể cả với chiến dịch đã tạo sẵn.'),
      tr('🖼️ Sửa lỗi gửi ảnh không kèm chữ trên Zalo: tự tách gửi riêng tin chữ + ảnh khi nội dung dài (>200 ký tự) hoặc có xuống dòng, tự dự phòng gửi chữ thường nếu Zalo từ chối định dạng (styles), hiển thị đủ mô tả ảnh (`title`/`description`) trong khung chat và loại bỏ biến thể trống.'),
    ],
    changes: [
      {
        category: 'fixed',
        items: [
          tr('Tự động nhận diện và chuẩn hoá SĐT Việt Nam/quốc tế (`09...`, `+84...`, `84...`) ngay cả khi lưu trực tiếp trong `contact_id` (không có tiền tố `phone:`) để gọi `findUser` lấy UID Zalo trước khi gửi, hết lỗi "Tham số không hợp lệ".'),
          tr('Trong hộp chọn đối tượng chiến dịch (tab UID), tự động chuyển SĐT dán nhầm sang định dạng `phone:0...`; đồng thời phân biệt lỗi giới hạn tìm kiếm SĐT của Zalo thay vì báo nhầm "Không tìm thấy SĐT".'),
          tr('Khắc phục tình trạng chỉ gửi ảnh mà mất chữ trên Zalo: thêm giới hạn `ZALO_CAPTION_LIMIT = 200` (tự động tách tin chữ + tin ảnh nếu nội dung dài hoặc nhiều dòng khi bật "Gộp ảnh + chữ"), tự thử lại chữ thường khi Zalo từ chối `styles`, tự thử lại bước gửi chữ nếu gửi sau ảnh bị gián đoạn, đọc đủ cả `title` và `description` ở `photoCaption()`, và lọc bỏ biến thể trống trước khi chọn ngẫu nhiên.'),
        ],
      },
    ],
  },
  {
    version: '2.0.9',
    date: '12/2026',
    type: 'patch',
    highlights: [
      tr('🛡️ Sửa dứt điểm lỗi "Cannot read properties of null (reading \'prepare\')" khi chuyển workspace, khởi tạo lại DB hoặc có nhiều luồng đọc/ghi SQLite cùng lúc.'),
      tr('⚡ Nâng cấp cơ chế đồng bộ tin nhắn số lượng lớn (Zalo, Facebook, Telegram): đồng bộ streaming lưu từng lô vào DB theo thời gian thực, tự chia nhỏ lô khi điện thoại quá tải, tự thử lại & nối tiếp tải file backup khi rớt mạng — không mất dữ liệu đã tải giữa chừng.'),
      tr('🔗 Sửa dứt điểm lỗi Zalo cứ ngắt kết nối rồi tự kết nối lặp lại (mã 3000) & tối ưu chia sẻ 2+ máy cùng IP/mạng LAN qua Cookie Đa Máy (tự ngắt phiên Zalo nội bộ trùng trên máy phụ, ưu tiên IP LAN thật thay vì card mạng ảo/VPN, thử toàn bộ IP LAN & tự bật Relay khi khởi động lại).'),
    ],
    changes: [
      {
        category: 'fixed',
        items: [
          tr('Sửa triệt để lỗi "Cannot read properties of null (reading \'prepare\')" trong DatabaseService: kiểm tra trạng thái mở của kết nối, tự động khôi phục kết nối DB chính khi bị đóng bất ngờ, bổ sung PRAGMA busy_timeout 15 giây cho toàn bộ kết nối SQLite và cơ chế tự thử lại khi SQLITE_BUSY.'),
          tr('Sửa lỗi đồng bộ tin nhắn Zalo số lượng lớn dễ thất bại giữa chừng: chuyển Sync v2 sang chế độ streaming lưu ngay từng lô 12 hội thoại vào SQLite (thay vì giữ toàn bộ trong RAM), tự động thử lại và tách nhỏ lô (12 → 6 → 3 → 1) khi gặp hội thoại nặng, tăng batchTimeout lên 3 phút và cache + retry giải mã ID.'),
          tr('Sửa lỗi đồng bộ Zalo cách cũ (backup) khi file lớn bị rớt mạng: tăng timeout chờ lên 2 phút, tự thử lại tối đa 4 lần có hỗ trợ HTTP Range resume tiếp tục tải phần còn lại, và cô lập lỗi znoise từng nhóm thay vì huỷ toàn bộ.'),
          tr('Tăng ổn định đồng bộ lịch sử số lượng lớn cho Facebook (tự thử lại khi lỗi mạng tạm thời theo trang/hội thoại) và Telegram (cô lập lỗi từng hội thoại & tự chờ FLOOD_WAIT thay vì dừng cả phiên đồng bộ).'),
          tr('Chặn vòng lặp ngắt kết nối ↔ tự kết nối Zalo (CloseReason 3000 / DuplicateConnection): chặn zca-js tự retry tức thì mã 3000, dừng tự nối lại nếu lặp ≥ 2 lần/3 phút kèm thông báo hướng dẫn rõ ràng.'),
          tr('Sửa rò rỉ WebSocket Zalo cũ tự đá phiên mới: ConnectionManager & ZaloLoginHelper luôn gọi listener.stop() khi thay phiên hoặc ngắt kết nối (kể cả lúc đang CONNECTING/RECONNECTING); ZaloService & CRMQueueService luôn lấy API Zalo mới nhất sau khi tự nối lại.'),
          tr('Sửa lỗi gửi tệp đính kèm Zalo ghi nhầm vào thư mục chỉ đọc app.asar trong bản cài đặt (chuyển sang os.tmpdir()), bảo toàn mã lỗi Zalo khi gửi thất bại để ghi nhận đầy đủ lịch sử giới hạn nền tảng (kể cả trong block tin nhắn & chiến dịch hỗn hợp), và xử lý an toàn cookie dạng mảng/object.'),
          tr('Khắc phục lỗi 2 app Zago Care cùng IP/LAN không dùng chung được Zalo: khi máy phụ dán Cookie Đa Máy, tự động ngắt và tắt phiên Zalo nội bộ trùng trên máy phụ (tránh chạy ngầm đá máy chính); ưu tiên IP Wi-Fi/Ethernet thật thay vì VPN/Docker/card ảo, xuất toàn bộ danh sách lanUrls, tự bỏ giới hạn localhost-only và bật relayAutoStart trên máy chính.'),
        ],
      },
    ],
  },
  {
    version: '2.0.8',
    date: '12/2026',
    type: 'patch',
    highlights: [
      tr('🔑 Bổ sung nút "Get Cookie / Chia sẻ 10 máy" ngay trong menu ⋮ của thẻ tài khoản Zalo trên màn hình Dashboard (ngoài mục Cài đặt → Tài khoản).'),
    ],
    changes: [
      {
        category: 'improved',
        items: [
          tr('Thêm mục "Get Cookie / Chia sẻ 10 máy" trực tiếp vào menu ba chấm (⋮) trên thẻ tài khoản Zalo ở Dashboard để mở nhanh hộp thoại lấy Cookie Đa Máy Realtime.'),
        ],
      },
    ],
  },
  {
    version: '2.0.7',
    date: '12/2026',
    type: 'minor',
    highlights: [
      tr('🍪 Get Cookie & Đồng bộ đa máy Realtime (tối đa 10 app dùng chung 1 tài khoản Zalo): đăng nhập song song không đá đăng xuất, đồng bộ tức thì tin nhắn & các chiến dịch đang chạy.'),
      tr('🛡️ Lịch sử giới hạn nền tảng & đồng hồ đếm ngược Reset: tự động ghi nhận khi Zalo, Facebook, Telegram hoặc chiến dịch chạm giới hạn và hiển thị thời gian reset.'),
      tr('🧭 Đồng nhất thanh menu chính theo 1 hướng cố định từ trên xuống trên mọi màn hình (không còn nhảy lúc ở trên lúc ở dưới).'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Nút "Get Cookie" trên từng tài khoản Zalo (Cài đặt → Tài khoản): xuất nhanh Cookie Đa Máy Realtime (tự bật đồng bộ LAN & Cloudflare Tunnel, hỗ trợ tối đa 10 máy song song, tách biệt hoàn toàn với danh sách Nhân viên) hoặc Cookie Zalo thuần JSON.'),
          tr('Nâng cấp tab Thêm tài khoản → Zalo → Cookies / Đa máy: tự động nhận diện Cookie Đa Máy Realtime (dán là đồng bộ ngay tin nhắn, CRM, chiến dịch đa luồng mà không đăng xuất máy chính) hoặc Auth JSON thuần.'),
          tr('Tab CRM → Giới hạn (và nút nhanh trên thanh trạng thái Queue): theo dõi toàn bộ lịch sử chạm giới hạn nền tảng (hạn mức 60 lượt/giờ, giới hạn ngày, Zalo chặn người lạ / kết bạn / tìm SĐT / mời nhóm, Telegram Flood Wait, Facebook Rate Limit) kèm đếm ngược thời gian reset theo thời gian thực.'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Đồng nhất thanh điều hướng bên trái theo 1 hướng duy nhất (menu chính luôn cố định ở phần trên, danh sách tài khoản ở dưới vạch ngăn) trên mọi màn hình Chat, CRM, Dashboard, Báo cáo và Cài đặt.'),
          tr('Xử lý dịu hơn khi kết nối Zalo gặp DuplicateConnection (code 3000) để tránh vòng lặp đá kết nối liên tục.'),
        ],
      },
    ],
  },
  {
    version: '2.0.6',
    date: '12/2026',
    type: 'minor',
    highlights: [
      tr('⚡ Chạy chiến dịch đa luồng thực sự (Multi-Threading): nhiều chiến dịch chạy song song cùng lúc mà không phải chờ chiến dịch trước hoàn thành.'),
      tr('🧵 Tuỳ chỉnh số luồng gửi đồng thời (1 / 2 / 3 / 5 / 10 luồng) ngay trong từng chiến dịch và theo dõi số chiến dịch / số luồng đang chạy theo thời gian thực.'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Cơ chế điều phối đa chiến dịch Round-Robin trong CRMQueueService: bật nhiều chiến dịch cùng lúc trên cùng một tài khoản sẽ chạy song song độc lập (giờ bắt đầu, giới hạn ngày và giãn cách của chiến dịch này không còn chặn chiến dịch khác).'),
          tr('Thêm tuỳ chọn "Số luồng song song (Threads)" (1, 2, 3, 5, 10 luồng) khi tạo/sửa chiến dịch để gửi đồng thời nhiều liên hệ trong cùng một chiến dịch.'),
          tr('Thanh trạng thái Queue hiển thị trực tiếp số chiến dịch và số luồng đang chạy song song; thẻ danh sách và chi tiết chiến dịch hiển thị số luồng cấu hình.'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Khóa nhận liên hệ nguyên tử (atomic pending → sending) trong SQLite đảm bảo các luồng song song không bao giờ gửi trùng một liên hệ.'),
          tr('Tự động khôi phục các liên hệ đang ở trạng thái sending nếu ứng dụng tắt đột ngột và phản hồi tức thì khi bấm Bắt đầu chiến dịch mới.'),
        ],
      },
    ],
  },
  {
    version: '2.0.5',
    date: '12/2026',
    type: 'minor',
    highlights: [
      tr('⚡ Cập nhật trực tiếp ngay trong ứng dụng trên cả macOS (chip Intel & chip M+) và Windows — không cần mở trình duyệt hay tải lại từ GitHub.'),
      tr('🔒 Tự động kiểm tra toàn vẹn SHA-512, tự thay thế ứng dụng an toàn có rollback và tự khởi động lại ở phiên bản mới.'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Cơ chế cập nhật trực tiếp cho macOS (cả Intel x64 và Apple Silicon arm64): tải trực tiếp gói .zip theo đúng chip, kiểm tra SHA-512, giải nén bằng ditto, tự thay thế Zago Care.app an toàn (có rollback nếu lỗi) và tự khởi động lại ứng dụng.'),
          tr('Cập nhật im lặng (silent install) trên Windows và tự khởi động lại ngay sau khi cài xong, không hiện lại trình cài đặt thủ công.'),
          tr('Tuỳ chọn tự động khởi động lại & cài đặt ngay khi tải xong (đếm ngược 3 giây, có thể hoãn) ngay trong hộp thoại cập nhật.'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Kiểm tra phiên bản mới trực tiếp qua CDN (latest-mac.yml / latest.yml), không còn bị giới hạn 60 lượt/giờ theo IP văn phòng của GitHub API.'),
          tr('Đảm bảo cờ thoát ứng dụng khi cập nhật không bị chặn bởi chế độ ẩn xuống khay hệ thống.'),
        ],
      },
    ],
  },
  {
    version: '2.0.4',
    date: '12/2026',
    type: 'patch',
    highlights: [
      tr('✅ Hoàn thiện rà soát toàn bộ mã nguồn: 0 lỗi TypeScript trên cả Electron & toàn bộ giao diện React, đồng bộ metadata Landing Page.'),
    ],
    changes: [
      {
        category: 'fixed',
        items: [
          tr('Sửa triệt để cảnh báo kiểu dữ liệu trong bộ tải phông chữ appFont.ts (đạt 0 lỗi tsc --noEmit toàn dự án).'),
          tr('Đồng bộ hoàn toàn tên gói & metadata JSON-LD của Landing Page về Go Media Vietnam / gonetwork.vn.'),
        ],
      },
    ],
  },
  {
    version: '2.0.3',
    date: '12/2026',
    type: 'patch',
    highlights: [
      tr('🛠️ Sửa lỗi kết nối IPC cho Form hỗ trợ Lark Bot và bộ chọn kênh cập nhật Realtime trong Cài đặt.'),
      tr('🤖 Chuẩn hoá thứ tự lịch sử tin nhắn (cũ → mới) cho Workflow AI và sửa nút thử cập nhật tự động trên macOS.'),
    ],
    changes: [
      {
        category: 'fixed',
        items: [
          tr('Bổ sung getter ipc.support và ipc.update trong src/ui/lib/ipc.ts giúp Form gửi báo lỗi Lark tự động đọc thông số máy & gửi ticket thành công, đồng thời kích hoạt nút kiểm tra/chọn kênh cập nhật Realtime.'),
          tr('Sửa nút "Thử cập nhật tự động" trên macOS không còn bị kẹt ở trạng thái Đang tải 0%.'),
          tr('Đảo thứ tự tin nhắn trong node zalo.getMessageHistory sang cũ → mới để AI hiểu đúng mạch hội thoại.'),
          tr('Escape chuỗi backtick trong log lỗi gửi Lark Bot để thẻ thông báo luôn hiển thị chuẩn.'),
        ],
      },
    ],
  },
  {
    version: '2.0.2',
    date: '12/2026',
    type: 'hotfix',
    highlights: [
      tr('🐛 Sửa lỗi crash ngay khi mở app trên macOS 11 Big Sur (Intel x64) do kiểu dữ liệu LSMinimumSystemVersion trong Info.plist.'),
    ],
    changes: [
      {
        category: 'fixed',
        items: [
          tr('Sửa lỗi __NSCFNumber _getCString trong LaunchServices trên macOS 11.7.10 Intel bằng cách giữ nguyên LSMinimumSystemVersion kiểu chuỗi ("11.0") của Electron 37.10.3.'),
        ],
      },
    ],
  },
  {
    version: '2.0.1',
    date: '12/2026',
    type: 'patch',
    highlights: [
      tr('🍎 Tối ưu tương thích macOS Intel (x64): hỗ trợ chạy mượt từ macOS 11 Big Sur (11.7.10+) trở lên.'),
      tr('🎨 Căn chỉnh lại bố cục cửa sổ bộ cài đặt .dmg gọn gàng hơn trên macOS.'),
    ],
    changes: [
      {
        category: 'fixed',
        items: [
          tr('Khắc phục lỗi "Ứng dụng yêu cầu macOS 12.0 hoặc mới hơn" trên máy Mac chip Intel chạy macOS 11 Big Sur (đóng gói bản Intel với Electron 37.10.3 + better-sqlite3 native x64).'),
          tr('Căn chỉnh bố cục cửa sổ DMG (540×380) giúp kéo thả Zago Care vào Applications rõ ràng và đẹp mắt hơn.'),
        ],
      },
    ],
  },
  {
    version: '2.0.0',
    date: '12/2026',
    type: 'major',
    highlights: [
      tr('🚀 Nâng cấp nền tảng Zago Care v2.0.0 trên lõi mới nhất: bổ sung đa kênh Facebook Messenger (hỗ trợ chat mã hóa E2EE), Telegram cá nhân & Telegram Bot song song cùng Zalo.'),
      tr('🛡️ Chống nhìn trộm, ẩn "Đang soạn tin" & "Đã xem", dịch tin nhắn tức thì, hình nền hội thoại, phông chữ & giao diện tự động theo hệ thống.'),
      tr('🧩 Hệ thống Ứng dụng mở rộng (Plugin), Public API & Webhook, đồng bộ & sao lưu Cloudflare R2 / Google Drive.'),
      tr('🤖 Giữ nguyên và tối ưu toàn bộ bộ nhận diện Go Media Vietnam cùng các node Workflow chuyên biệt (đọc thẻ hội thoại AI handoff, theo dõi lịch sử tin nhắn nhân viên 15 phút, kiểm tra cập nhật chủ động).'),
      tr('💻 Hỗ trợ đầy đủ đồng bộ 3 nền tảng: Windows (x64), macOS Intel (x64) và macOS Apple Silicon (M1/M2/M3/M4+).'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Hỗ trợ đa kênh hợp nhất: Zalo cá nhân / Business, Facebook Messenger (gồm chat mã hóa đầu cuối E2EE), Telegram cá nhân và Telegram Bot trong cùng một hộp thư.'),
          tr('Chống nhìn trộm (Ctrl+Shift+H), ẩn trạng thái "Đang soạn tin" & "Đã xem", dịch tin nhắn thủ công hoặc tự động, tuỳ biến hình nền hội thoại và phông chữ.'),
          tr('Hệ thống Plugin / Ứng dụng mở rộng, gần 300 Public API và Webhook tích hợp hệ thống ngoài.'),
          tr('Hỗ trợ đa ngôn ngữ giao diện và tự động chuyển Sáng / Tối theo hệ điều hành.'),
          tr('Hỗ trợ bộ cài đặt và cập nhật tự động tách biệt không xung đột cho Windows (x64), macOS Intel (x64) và macOS Apple Silicon (arm64).'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Giữ nguyên toàn bộ dữ liệu Zago Care v1.1.0 (Zago Care-tool.db, Zago Care-config.json) khi nâng cấp, không cần đăng nhập lại.'),
          tr('Bảo toàn node Workflow "Đọc thẻ hội thoại" (zalo.getThreadLabels — AI handoff theo thẻ Local) và logic theo dõi lịch sử tin nhắn nhân viên 15 phút (lastSelfMessageMinutesAgo).'),
          tr('Tối ưu mạnh hiệu năng khung chat hội thoại dài, đồng bộ tin nhắn cũ từ điện thoại và tìm kiếm tin nhắn không dấu.'),
        ],
      },
    ],
  },
  {
    version: '26.12.1',
    date: '12/2026',
    type: 'minor',
    highlights: [
      tr('📍 Mở đúng tin chưa đọc như Telegram: vào hội thoại là tới tin chưa đọc đầu tiên, đọc tới đâu tính đã đọc tới đó, lần sau mở lại đúng chỗ.'),
      tr('🔄 Messenger không lỡ tin: tự kết nối lại khi máy thức dậy, tự tải tin đến lúc Zago Care tắt; reel bấm là xem ngay trong app.'),
      tr('🛡️ Chống nhìn trộm: làm mờ tin nhắn, tên, ảnh đại diện, rê chuột mới hiện; ẩn Đang soạn tin và Đã xem với người bên kia.'),
      tr('🌐 Dịch tin nhắn: chuột phải chọn Dịch, hoặc bật tự dịch tin đến sang ngôn ngữ bạn chọn.'),
      tr('🤖 AI trả lời xong vẫn để chưa đọc: hội thoại AI vừa trả lời thay bạn hiện như tin mới để bạn xem lại.'),
      tr('⚡ Mượt khi máy bận: ổ đĩa quá tải, Telegram tải nhiều tin hay tải tệp không còn làm app khựng.'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Mở hội thoại có tin chưa đọc thì tới ngay tin chưa đọc đầu tiên như Telegram, có vạch Tin nhắn chưa đọc (Zalo, Telegram, Facebook). Đọc tới đâu tính đã đọc tới đó, Telegram trên điện thoại cũng giảm theo; thoát giữa chừng thì lần sau mở lại đúng chỗ; nút xuống cuối hiện số tin chưa đọc. Zalo, Facebook báo Đã xem khi bạn đọc tới tin mới nhất.'),
          tr('Chống nhìn trộm (Cài đặt → Hội thoại): làm mờ dòng tin cuối trong danh sách, tin trong khung chat (cả tin ghim, ảnh, tệp, link ở khung bên phải), ảnh đại diện, tên và số điện thoại; rê chuột vào là hiện. Ctrl+Shift+H che hoặc hiện nhanh tất cả; đang che thì thông báo trên màn hình không hiện nội dung tin.'),
          tr('Ẩn "Đang soạn tin" và ẩn "Đã xem" (mọi kênh): người bên kia không thấy bạn đang gõ hay đã đọc; trong Zago Care hội thoại vẫn tính là đã đọc.'),
          tr('Dịch tin nhắn: chuột phải vào tin chọn Dịch, bản dịch hiện ngay dưới tin; bật Tự dịch tin đến thì tin nhận được trong hội thoại đang mở tự dịch sang ngôn ngữ bạn chọn. Dịch được cả chú thích ảnh, video, tệp và link.'),
          tr('AI trả lời xong thì để chưa đọc (bật sẵn, Cài đặt → Hội thoại): hội thoại vừa được workflow có bước AI hoặc plugin trợ lý AI trả lời thay bạn hiện như tin chưa đọc, không bị trôi mất.'),
          tr('Hình nền hội thoại: 6 mẫu (chấm bi, ô lưới, gợn sóng, bạc hà, hoàng hôn, bầu trời đêm) hoặc ảnh từ máy; cỡ chữ tin nhắn chỉnh riêng cho khung chat.'),
          tr('Phông chữ cho cả ứng dụng (Cài đặt → Giao diện): chọn phông có tiếng Việt hoặc gõ tên phông khác, mất mạng thì dùng phông hệ thống. Giao diện có thêm Theo hệ thống: tự sáng hoặc tối theo Windows, macOS.'),
          tr('Facebook Messenger tự tải tin bị lỡ khi tắt Zago Care, gập máy hay mất mạng: mở lại là tin về đủ, số chưa đọc khớp Messenger (đã đọc trên điện thoại thì không báo lại).'),
          tr('Facebook Messenger: bấm reel, video được chia sẻ là xem ngay trong Zago Care, không phải mở trình duyệt.'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Hội thoại dài mượt hơn: hàng nghìn tin chưa đọc vẫn mở ngay, cuộn lên rất xa không còn làm app nặng dần; nhảy tới tin cũ (tìm kiếm, trích dẫn) rồi cuộn xuống thì tải tiếp tin mới hơn.'),
          tr('Telegram: hội thoại thiếu một đoạn tin (tắt Zago Care lâu, mạng chập chờn) thì khi mở hoặc cuộn tới, Zago Care tự tải bù đoạn đó từ Telegram; vạch Tin nhắn chưa đọc nằm đúng chỗ như trên Telegram.'),
          tr('Đánh dấu chưa đọc giữ nguyên tới khi bạn mở hội thoại trong Zago Care (mọi kênh): đọc trên điện thoại hay tin bạn tự gửi không còn xoá dấu. Zalo gắn thêm dấu chưa đọc lên Zalo.'),
          tr('Cài đặt có mục Hội thoại mới (mở đầu tiên) gom chống nhìn trộm, trạng thái gửi cho người khác, dịch tin, hình nền, cỡ chữ tin và phím tắt; mẫu tin nhắn nhanh và nhãn hội thoại chuyển sang mục Tin nhắn nhanh/Nhãn.'),
          tr('Kéo chuột để chọn nhiều tin nay tắt được (Cài đặt → Hội thoại): tắt thì kéo chuột chỉ bôi đen chữ, chọn nhiều tin bằng Chọn tin nhắn trong menu tin.'),
          tr('Đồng bộ tin nhắn Zalo từ điện thoại dùng cách mới như Zalo Web: điện thoại gửi đúng các tin trong khoảng đã chọn, không còn phải tạo bản sao lưu cả kho tin (bước hay báo Chuẩn bị dữ liệu thất bại). Vẫn chọn được Cách cũ trong hộp đồng bộ.'),
          tr('Tự mở cùng máy nay mở luôn cửa sổ Zago Care như các app khác, không chỉ chạy ngầm ở khay. Muốn chạy ngầm như trước thì bật Chạy ngầm ở khay ở Cài đặt → Thông báo → Khởi động cùng máy.'),
          tr('Popup trên màn hình và âm thanh báo tin mới: Telegram báo cả tin mới đến qua bước đồng bộ lại (nhóm đông, vừa rớt mạng); ở mọi kênh, tin tải lại hoặc tin cũ hơn 10 phút không còn kêu, không bật popup; nhiều tin đến cùng lúc chỉ kêu một lần.'),
          tr('Telegram: hội thoại ghim trên Telegram nay cũng ghim trong Zago Care, đúng thứ tự như Telegram; ghim hay bỏ ghim ở máy khác thì Zago Care đổi theo.'),
          tr('Tìm hội thoại theo từng từ như Telegram: không cần gõ liền, đúng thứ tự hay có dấu (gõ 2026 sale ra Sale Team 2026); tìm được cả hội thoại chưa tải trong danh sách.'),
          tr('App mượt hơn khi Telegram tải nhiều tin hay ổ đĩa đang bận: lưu tin không còn bắt giao diện chờ ổ đĩa, tải lịch sử ghi đĩa ít hơn nhiều, việc chạy nền tự chậm lại khi máy nặng; tin mới vẫn đến ngay.'),
          tr('Tải, gửi tệp Telegram không còn làm app khựng (phần giải mã chạy ở luồng riêng); danh sách hội thoại dài cuộn nhẹ hơn; Nhật ký ghi rõ cửa sổ nào đang tốn RAM.'),
          tr('API, ứng dụng: đánh dấu chưa đọc dùng được cho mọi kênh; lý do ai_reply (AI vừa trả lời) làm theo cài đặt AI trả lời xong thì để chưa đọc.'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa trả lời tin video: khung trả lời và phần trích dẫn hiện ảnh thu nhỏ của video kèm dấu phát, không còn ô ảnh lỗi.'),
          tr('Sửa chuyển tiếp video bị ghi là Hình ảnh: hộp chuyển tiếp ghi đúng loại tin (video, ảnh, tệp, sticker...) và có ảnh thu nhỏ.'),
          tr('Sửa bôi đen nhiều tin rồi sao chép bị dính emoji của nút thả cảm xúc và nhãn ngày (vd Hôm qua) khi dán: nay chỉ còn nội dung tin.'),
          tr('Sửa Ctrl+Tab chuyển tài khoản khi có nhiều tài khoản: hàng thẻ tự trượt theo tài khoản đang chọn, không còn che mất các tài khoản phía sau.'),
          tr('Sửa Facebook Messenger: khách có hai cuộc trò chuyện trên Messenger (chat thường và chat mã hóa) thì tin trả lời từ Zago Care có khi rơi sang cuộc trò chuyện khách không đọc. Nay Zago Care trả lời đúng cuộc trò chuyện khách vừa nhắn.'),
          tr('Sửa đăng nhập Facebook Messenger báo lỗi unexpected new screen ở một số tài khoản: Facebook hỏi chọn tài khoản sau mã xác minh thì Zago Care tự chọn (một tài khoản) hoặc cho chọn; bước đăng nhập Zago Care chưa hỗ trợ thì báo rõ và gợi ý dùng tab Cookie.'),
          tr('Sửa menu ba chấm của hội thoại bị cắt mất các mục cuối khi mở gần đáy cửa sổ hoặc dùng cỡ chữ lớn: nay menu tự mở lên trên hoặc sang trái cho vừa.'),
          tr('Sửa nhóm Telegram tự thành đã đọc dù chưa mở, nhất là khi đổi tài khoản: nay tin chưa đọc chỉ mất khi bạn mở hội thoại hoặc đã đọc trên Telegram ở máy khác.'),
          tr('Sửa nhóm, kênh Telegram đang ghim bị chuyển nhầm vào mục Khác (không kêu, không đếm tin chưa đọc): nay nằm ở danh sách chính, các nhóm đã lỡ vào Khác tự quay về.'),
          tr('Sửa tin Facebook dạng thẻ (bài đăng, reel, link mà Trang chia sẻ) hiện khác Messenger: mỗi thẻ không còn hiện hai lần, ảnh giữ đúng khung (reel dọc có dấu phát), bài đăng dài được thu gọn kèm Xem thêm.'),
          tr('Sửa Facebook: có tài khoản không tự kết nối lại sau khi gập máy mở lại, hoặc báo Offline vài phút sau khi mở app dù tin vẫn về, phải bấm Kết nối lại. Nay mọi tài khoản tự kết nối lại ngay khi máy thức dậy, khi Facebook báo lỗi đồng bộ hoặc khi tin thường ngừng về dù chat mã hóa vẫn chạy, và không còn báo Offline sai.'),
          tr('Sửa Đồng bộ tin nhắn Facebook (thanh trên) không tải các tin đến lúc Zago Care tắt: nay tải đủ từ tin mới nhất trở về.'),
          tr('Sửa sticker Messenger trong tin tải từ lịch sử chỉ hiện chữ "[Sticker]": nay hiện đúng hình và tự lưu về máy.'),
          tr('Sửa ảnh đại diện người gửi bị lệch xuống dưới ở tin có cảm xúc (Facebook, Zalo): nay nằm ngang hàng với tin.'),
        ],
      },
      {
        category: 'security',
        items: [
          tr('Dịch tin nhắn và phông chữ chỉ gửi dữ liệu ra ngoài khi bạn dùng: Dịch gửi chữ của tin tới Google Dịch (Tự dịch tắt sẵn), phông khác mặc định tải từ Google Fonts. Không gửi tài khoản hay cookie, bản dịch không lưu lại; Điều khoản trên gotek.asia đã ghi rõ.'),
        ],
      },
    ],
  },
  {
    version: '26.12.0',
    date: '12/2026',
    type: 'major',
    highlights: [
      tr('🗳️ Bình chọn Telegram như app Telegram: bình chọn, rút lại và xem ai đã chọn ngay trong Deplao.'),
      tr('🧩 Lên siêu nhóm không mất lịch sử: tin của nhóm Telegram cũ hiện tiếp ngay trong siêu nhóm.'),
      tr('⚡ Khung chat mượt hơn: hội thoại dài, tin mới, cuộn xem tin cũ không còn làm cả app vẽ lại.'),
      tr('🔍 Tìm tin nhắn đủ hơn: gõ không dấu vẫn ra, tìm cả chú thích ảnh, tên tệp, trong mọi tài khoản.'),
      tr('✅ Không trả lời, không đếm tin hai lần: mỗi tin chỉ chạy workflow một lần, đổi hội thoại không tự đánh dấu đã đọc.'),
      tr('📝 Ghi chú, ảnh dán tiện hơn: nút Ghi chú có số ghi chú ngay trên thanh công cụ, ảnh dán xem lớn được trước khi gửi.'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Telegram: bình chọn ngay trong Zago Care như trên app Telegram: chọn một hay nhiều đáp án, đố vui hiện đáp án đúng sai, rút lại bình chọn được; bình chọn công khai xem được ai đã chọn từng đáp án.'),
          tr('Trợ lý AI dùng được nền tảng AI do ứng dụng đã cài cung cấp: khi tạo trợ lý chọn nhóm Từ ứng dụng, danh sách mô hình và nút kiểm tra kết nối lấy từ ứng dụng.'),
          tr('Ứng dụng đã cài gửi được thông báo nhỏ lên Deplao.'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Khung chat mượt hơn ở hội thoại dài: rê chuột, chuột phải, mở thanh cảm xúc, cuộn, người kia đang nhập, đã xem hay tin mới chỉ vẽ lại đúng tin liên quan thay vì cả khung chat.'),
          tr('Tin mới ở hội thoại đang mở hay hội thoại khác, thông báo nhỏ và lần kiểm tra kết nối mỗi phút không còn làm cả app vẽ lại; danh sách hội thoại vẽ nhanh hơn.'),
          tr('Cuộn lên xem tin cũ không còn dựng lại toàn bộ tin đang hiện; bảng emoji mở lần đầu không còn đứng một nhịp; kéo đổi độ rộng cột hội thoại mượt hơn.'),
          tr('Tìm tin nhắn: hộp thư gộp tìm trong mọi tài khoản, gõ số điện thoại cũng tìm trong tin nhắn, kết quả xếp mới nhất trước và có Tải thêm; ô tìm trong một hội thoại tìm đủ tin của hội thoại đó.'),
          tr('Telegram: thẻ bình chọn làm lại giống Telegram: ghi rõ bình chọn công khai, ẩn danh hay đố vui, kết quả có phần trăm và thanh màu hợp với khung tin.'),
          tr('Ảnh dán hay kéo vào ô chat hiện nguyên ảnh thay vì bị cắt vuông; bấm vào ảnh để xem lớn, phóng to và lướt qua các ảnh trước khi gửi.'),
          tr('Nút Ghi chú nằm ngay trên thanh công cụ ô chat thay vì trong menu ba chấm; hội thoại có ghi chú đã lưu hiện số ghi chú màu cam, mở hội thoại là biết.'),
          tr('API và ứng dụng: gửi tin vào chủ đề Telegram (topic_id); bot Telegram trả lời đúng chủ đề, hiện đang soạn và tải được tệp của tin khi cần; ứng dụng cắt được khung hình video.'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa Telegram: nhóm thường nâng cấp lên siêu nhóm bị mất hết lịch sử chat. Nay tin của nhóm cũ hiện tiếp ngay trong siêu nhóm như Telegram (chỉ xem), nhóm cũ không còn nằm riêng trong danh sách.'),
          tr('Sửa workflow trả lời hai lần cho cùng một tin (tin Telegram trong siêu nhóm, kênh có @nhắc tên, link hay ảnh; tin Facebook về hai đường): mỗi tin chỉ chạy workflow một lần.'),
          tr('Sửa tin Telegram trong siêu nhóm, kênh có @nhắc tên, link hay ảnh bị tính chưa đọc, kêu chuông và báo hai lần.'),
          tr('Sửa đổi tài khoản, đổi hội thoại hay quay lại cửa sổ làm hội thoại tự bị đánh dấu đã đọc (lỡ tin mới) ở mọi kênh; giữ phím Tab không còn mở và đọc liên tiếp nhiều hội thoại.'),
          tr('Sửa Telegram: tin cuối được sửa (vd bot sửa "đang xử lý" thành câu trả lời) mà dòng hội thoại vẫn hiện chữ cũ.'),
          tr('Sửa Telegram: tài khoản vừa thêm không hiện avatar các hội thoại 1-1 trong danh sách, phải mở từng hội thoại; nay avatar tải dần theo các dòng đang xem.'),
          tr('Sửa tìm kiếm tin nhắn bỏ sót rất nhiều tin: chỉ mục tìm kiếm được dựng lại (tự chạy nền vài phút sau khi mở app), gõ không dấu ra đúng chữ có dấu (cong ra Cộng, nguyen ra Nguyễn), tìm được cả chú thích ảnh, tên tệp, tiêu đề link.'),
          tr('Sửa nút Thêm tệp của task (Quản lý công việc) không đính kèm được tệp chọn từ máy.'),
        ],
      },
      {
        category: 'security',
        items: [
          tr('Ứng dụng và API không còn đính kèm được tệp bất kỳ trên máy vào task: chỉ tệp đã tải lên, tệp trong thư mục của chính ứng dụng hoặc tệp task đang có.'),
          tr('Tin nhắn, sự kiện và danh sách thành viên trả qua API, ứng dụng không còn kèm đường dẫn tệp trên máy (ảnh trích dẫn Telegram, avatar thành viên).'),
        ],
      },
    ],
  },
  {
    version: '26.11.3',
    date: '11/2026',
    type: 'minor',
    highlights: [
      tr('💬 Facebook đầy đủ hơn: bình chọn, cuộc gọi, thẻ vị trí, link, reel, nhãn dán, tin thoại và chữ định dạng hiện như trên Messenger.'),
      tr('🔐 Chat mã hóa Messenger: mở khóa tin cũ bằng mã PIN, quản lý nhóm mã hóa, tin tự hủy có đồng hồ và dòng báo; Zago Care vẫn giữ tin.'),
      tr('📨 Gửi Facebook chắc hơn: tin 1-1 bị Messenger từ chối thì tự gửi lại đúng kiểu, không còn báo lỗi 405.'),
      tr('🗑️ Xóa an toàn hơn: xóa hội thoại chỉ xóa trong Zago Care, muốn xóa cả trên Zalo hay Messenger thì tích ô.'),
      tr('🎞️ Zalo có GIF: tab GIF trong khung sticker, có GIF thịnh hành, chủ đề và ô tìm kiếm.'),
      tr('⚡ Mượt hơn: chọn sticker, GIF xong gõ tiếp được ngay, tua video không còn lỗi, app không trắng màn hình hay đứng ở Đang tải.'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Zalo: thêm tab GIF trong khung sticker, có GIF thịnh hành, chủ đề và ô tìm kiếm; bấm vào GIF là gửi.'),
          tr('Facebook: tin nhắn của người lạ (tin nhắn chờ trên Messenger) nằm ở Khác, có thanh Chấp nhận / Xóa ngay trong cuộc trò chuyện.'),
          tr('Facebook: tìm người trên Messenger ngay trong ô tìm kiếm và bắt đầu cuộc trò chuyện mới.'),
          tr('Facebook: bình chọn hiện đủ lựa chọn và bình chọn được trong Zago Care; cuộc gọi hiện thành thẻ cuộc gọi; vị trí, link và reel hiện thành thẻ có ảnh, reel xem được ngay.'),
          tr('Facebook: tab nhãn dán (nút Thích và nhãn dán đã dùng), @nhắc tên trong nhóm, ghi âm gửi đi là tin nhắn thoại.'),
          tr('Facebook: quản lý nhóm trong Zago Care (thêm, xóa thành viên, quản trị viên, đổi ảnh nhóm, rời nhóm); danh sách thành viên lấy từ Messenger.'),
          tr('Facebook: mở khóa tin nhắn cũ của chat mã hóa bằng mã PIN Messenger; Zago Care không lưu mã PIN.'),
          tr('Facebook: hiện chữ định dạng như trên Messenger (đậm, nghiêng, gạch ngang, code, trích dẫn).'),
          tr('Facebook: nhóm chat mã hóa nay thêm, xóa thành viên và rời nhóm được; tên nhóm, thành viên và hẹn giờ tự hủy cũng được cập nhật.'),
          tr('Facebook: chat mã hóa bật tin tự hủy thì Zago Care hiện đồng hồ ở tên cuộc trò chuyện, ở từng tin và dòng báo khi bật hoặc tắt. Messenger tự xóa, Zago Care vẫn giữ tin. Tin gửi từ Zago Care cũng tự hủy như tin gửi từ Messenger.'),
          tr('Facebook: chat mã hóa hiện ảnh và video xem một lần, tin nhắc lại, vị trí chia sẻ dạng thẻ, trả lời story và chữ đi kèm thẻ liên kết.'),
          tr('Zalo: người xin vào nhóm trả lời câu hỏi của nhóm thì câu trả lời hiện ngay dưới tên ở Chờ duyệt vào nhóm; API GET pending-members trả thêm answer và answers.'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Xóa hội thoại nay mặc định chỉ xóa trong Deplao. Muốn xóa cả trên Zalo hoặc Messenger thì tích ô khi xóa; API công khai có thêm tham số delete_on_channel.'),
          tr('Tin file là ảnh (vd ảnh gửi dạng tệp trên Telegram): bấm vào là xem ngay trong app và lướt được sang ảnh khác; nút ↗ vẫn mở bằng app trên máy.'),
          tr('Zalo: nâng thư viện kết nối lên bản mới, tự dùng đúng phiên bản Zalo Web đang chạy.'),
          tr('Facebook: tắt thông báo, xóa cuộc trò chuyện, Xóa (chỉ mình tôi) và tin đã ghim đồng bộ với Messenger; chat mã hóa có đang soạn và đã xem.'),
          tr('Facebook: chat mã hóa đánh dấu đã đọc, tắt thông báo, xóa, chấp nhận tin nhắn chờ và nhận tin ghim đúng cuộc trò chuyện trên Messenger.'),
          tr('Facebook: đọc tin trên điện thoại hoặc Messenger web thì Zago Care cũng bỏ số tin chưa đọc.'),
          tr('Facebook: chặn, bỏ chặn và đổi tên nhóm đi qua kết nối Messenger như Messenger web; cuộc trò chuyện đã chặn có thanh báo kèm nút Bỏ chặn.'),
          tr('Facebook: chat 1-1 được Messenger chuyển sang mã hóa thì Zago Care biết ngay và gửi đúng kiểu từ tin đầu tiên.'),
          tr('Facebook: nhóm được chuyển sang mã hóa giữ lịch sử cũ trong nhóm mới; tên thành viên nhóm mã hóa được tự tra.'),
          tr('Facebook: tin mã hóa chưa giải mã được hiện ô chờ, tự thay bằng tin thật khi người gửi gửi lại.'),
          tr('Facebook: tin nhắn chờ và trạng thái chặn đổi trên thiết bị khác cũng được cập nhật; ảnh nhóm đổi trên Messenger hiện ngay trong danh sách.'),
          tr('Facebook: danh sách hội thoại và thông báo không còn hiện dấu định dạng như * và _.'),
          tr('Facebook: ảnh, video của tin cũ bị hỏng link được tự tải lại từ Messenger.'),
          tr('Facebook: ghim tin trong Zago Care báo rõ là chỉ ghim trong Zago Care, vì Messenger chưa nhận ghim từ Deplao.'),
          tr('Facebook: có người bình chọn thì thẻ bình chọn hiện lại ngay dưới dòng bình chọn mới nhất, như Messenger.'),
          tr('Facebook: thẻ bình chọn hiện ảnh người đã chọn ở từng lựa chọn; bấm dòng số người đã bình chọn để xem tên.'),
          tr('Ô @nhắc tên trong nhóm không còn gợi ý chính tài khoản đang dùng.'),
          tr('Cửa sổ Có bản cập nhật hiện ghi chú phiên bản theo ngôn ngữ của app: tiếng Việt cho người dùng tiếng Việt, tiếng Anh cho ngôn ngữ khác.'),
          tr('Kênh Facebook nay mang tên Facebook Messenger và dùng icon Messenger trên giao diện, đúng với tính năng chat.'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa gửi tin Facebook 1-1 báo lỗi (vd mã 405) khi Messenger không nhận tin mã hóa: nay tự gửi lại kiểu thường một lần; ngược lại chat thường đã được Messenger nâng lên mã hóa cũng tự gửi lại kiểu mã hóa. Cách nào gửi được thì các lần sau dùng luôn.'),
          tr('Sửa tua video hay hiện Không thể phát video: tua tới đâu xem tiếp tới đó; nếu video lỗi giữa chừng, Zago Care tự tải lại và phát tiếp đúng chỗ.'),
          tr('Sửa một phần giao diện bị lỗi làm trắng cả cửa sổ: nay chỗ đó hiện nút Thử lại, Tải lại và lỗi được ghi vào Nhật ký.'),
          tr('Sửa màn hình Đang tải giao diện đôi khi đứng mãi sau khi mở máy (phải bấm F5): sau 15 giây có nút Tải lại, sau 30 giây app chưa chạy được thì Zago Care tự tải lại; Nhật ký ghi lý do.'),
          tr('Sửa chọn sticker, GIF xong phải chờ gửi xong mới gõ tiếp được: nay ô chat trống và con trỏ quay lại ngay, sticker Zalo hiện trong khung chat ngay lúc bấm.'),
          tr('Sửa xem ảnh, bấm nút ở khung chat hay chi tiết hội thoại làm ô chat mất con trỏ: nay con trỏ tự quay lại ô chat, cả sau khi đóng ảnh hoặc hộp thoại.'),
          tr('Sửa máy nhân viên phải F5 hoặc mở lại app mới thấy tin vừa đồng bộ trên máy Boss (Zalo từ điện thoại, Facebook, Telegram): nay danh sách hội thoại và hội thoại đang mở tự cập nhật khi đồng bộ xong.'),
          tr('Sửa Zalo: tin nhắn riêng của một số người không hiện trong Deplao.'),
          tr('Sửa Zalo: ảnh đại diện của liên hệ và thành viên nhóm lâu ngày không hiện (link ảnh của Zalo hết hạn sau khoảng 2 tháng); nay Zago Care tự lấy lại trong nền.'),
          tr('Sửa API tải tin cũ của nhóm Zalo báo lỗi 404 (Zalo đã đổi cách tải); nay lật trang được bằng next_cursor.'),
          tr('Sửa Zalo: thẻ nhắc hẹn hiện đủ tên nhắc hẹn thay vì bị cắt bằng dấu ba chấm; ô lịch trên thẻ không còn cắt đôi tên thứ khi dùng tiếng Anh.'),
          tr('Sửa Danh sách chờ duyệt trong cài đặt nhóm Zalo luôn trống dù đang có người chờ duyệt.'),
          tr('Sửa Facebook: hội thoại mới hiện tên và ảnh ngay, không cần bấm vào; hội thoại tìm thấy khi đồng bộ cũng được lấy tên, ảnh; nhóm mới không còn bị coi là chat 1-1.'),
          tr('Sửa Facebook, Telegram: Xóa (chỉ mình tôi) không còn xóa luôn tin của người kia; thu hồi thất bại thì báo lỗi thay vì báo đã thu hồi.'),
          tr('Sửa Facebook: gửi ghi âm được; tin âm thanh phát được; cảm xúc của người khác và việc gỡ cảm xúc hiện đúng; tên người gửi trong nhóm còn sau khi mở lại app.'),
          tr('Sửa Facebook: chữ gửi kèm link hay bài chia sẻ không còn bị ẩn; video, GIF chưa tải về bấm là xem được; album ảnh mã hóa hiện đủ ảnh; trả lời tin cũ hiện đúng nội dung và người được trích.'),
          tr('Sửa Facebook: hội thoại lấy từ danh sách cũ không còn xếp cuối và hiện ngày năm 1970; người lạ trong nhóm không còn hiện thành hội thoại trống.'),
          tr('Sửa Facebook: thả cảm xúc, sửa tin và tạo bình chọn trong nhóm không lên Messenger; sửa tin thất bại không còn báo đã sửa.'),
          tr('Sửa Facebook: bình chọn trong nhóm chỉ hiện dòng đã tạo cuộc thăm dò ý kiến, nay hiện thẻ để bình chọn ngay.'),
          tr('Sửa Facebook: đang soạn trong nhóm không hiện bên Messenger; chat mã hóa gửi và nhận được đang soạn khi mở cuộc trò chuyện.'),
          tr('Sửa Facebook: tin bị thu hồi không còn nằm trên thanh ghim và ở dòng xem trước của danh sách hội thoại.'),
          tr('Sửa Facebook: nhãn dán nhận trong chat mã hóa hiện ở tab nhãn dán để gửi lại; phím Esc đóng tab nhãn dán.'),
          tr('Sửa khung Xem nội dung cũ của tin đã sửa bị mờ, khó đọc: nay rõ như khung trích dẫn.'),
          tr('Sửa Facebook: ảnh nhóm thành chữ cái sau khi mở lại app hoặc có tin mới (link ảnh của Facebook hết hạn); nay giữ ảnh đã lưu trong máy và tự tải lại khi ảnh lỗi.'),
          tr('Sửa Facebook: ảnh, video cũ của chat mã hóa mà Messenger không còn lưu nay hiện Ảnh đã hết hạn (có nút thử lại), không báo lỗi và tải lại liên tục.'),
          tr('Sửa Facebook: ảnh đại diện bị lỗi hoặc chỉ hiện chữ cái ở CRM, Tạo nhóm, Thêm thành viên, danh sách thành viên, gợi ý @ và tìm kiếm.'),
          tr('Sửa Telegram: nhóm mới được thêm vào hiện đúng số thành viên ngay (trước chỉ hiện 1 người đến khi mở Thành viên); danh sách Thành viên không còn quay Đang đồng bộ thành viên lần đầu mãi khi đã có đủ người.'),
          tr('Sửa gửi link trên Telegram phải mở lại hội thoại mới thấy khung xem trước (ảnh, tên trang, mô tả): nay khung hiện ngay sau khi gửi.'),
          tr('Sửa kho Ảnh/Video ở bảng bên phải thiếu ảnh Telegram gửi dạng file (vd ảnh chụp màn hình dán từ Telegram Desktop): nay ảnh nào hiện như ảnh trong khung chat đều có trong kho và khi lướt xem ảnh.'),
        ],
      },
      {
        category: 'security',
        items: [
          tr('Facebook: tài khoản dùng proxy nay gửi cả thao tác nhóm (đổi tên, biệt danh, quản trị viên, link nhóm) và thu hồi tin qua proxy, không lộ IP máy.'),
          tr('Facebook: kết nối Messenger và chat mã hóa cũng đi qua proxy của tài khoản.'),
        ],
      },
      {
        category: 'removed',
        items: [
          tr('Telegram: bỏ nháy đúp vào tin để thả cảm xúc; nháy đúp giờ bôi đen chữ như bình thường, thả cảm xúc bằng nút ở mép tin.'),
        ],
      },
    ],
  },
  {
    version: '26.11.2',
    date: '11/2026',
    type: 'minor',
    highlights: [
      tr('😀 Thả cảm xúc giống Zalo và Telegram: tin Zalo có nút ở góc tin, thanh 👍 ❤️ 😆 😮 😭 😡 và nút ✕ để gỡ; tin Telegram có cảm xúc nằm trong khung tin, nháy đúp để thả nhanh.'),
      tr('🧸 Kho sticker Zalo như trên Zalo: 50 bộ có sẵn, nút + thêm 182 bộ miễn phí, gợi ý sticker hiện ngay từ 1 ký tự.'),
      tr('📣 Chiến dịch gửi được video và tệp, tự gắn nhãn cho người đã gửi xong, có thêm biến {gender} và {phone}.'),
      tr('💬 Facebook chạy được chiến dịch nhắn tin.'),
      tr('📨 Sửa tin nhắn Facebook realtime: tin Messenger mới lại về ngay khi có người nhắn.'),
      tr('🖼️ Telegram gửi và chuyển tiếp nhiều ảnh thành một album, không còn mỗi ảnh một tin.'),
      tr('🖥️ Hết màn hình đen sau khi gập máy hay khoá màn hình; mở app có màn hình chờ thay cho cửa sổ tối trống.'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Kho sticker Zalo như trên Zalo: 50 bộ sticker có tên và ảnh đại diện (Trọc Trắng, Mèo Méo Meo…), cuộn xem liền từng bộ, thanh chọn bộ ở dưới. Mở bảng sticker là vào thẳng kho, không phải chờ tải hay bấm Tải kho sticker như trước.'),
          tr('Nút + cuối thanh chọn bộ mở thêm 182 bộ sticker khác của Zalo, đều miễn phí: bấm Tải về là bộ có ngay trong kho, bấm Gỡ để bỏ ra.'),
          tr('Chiến dịch gửi kèm video và tệp (Zalo, Telegram, Telegram Bot, Facebook): form chiến dịch có ô Đính kèm video và Đính kèm tệp; gửi theo thứ tự chữ, ảnh, video, tệp, mỗi video và mỗi tệp là một tin riêng.'),
          tr('Chiến dịch có mục Gắn nhãn khi gửi xong: chọn nhiều nhãn Local và một nhãn Zalo (chỉ kênh Zalo), chỉ gắn cho người đã gửi thành công, kể cả chiến dịch kết bạn và mời vào nhóm. Zalo chỉ cho một nhãn mỗi hội thoại nên nhãn Zalo mới thay nhãn cũ.'),
          tr('Chiến dịch có thêm biến {gender} (giới tính) và {phone} (số điện thoại), dùng được cả trong lời mời kết bạn; nút ? cạnh Chèn biến cho biết biến nào dùng được ở kênh nào và lấy giá trị từ đâu.'),
          tr('Facebook: tài khoản Facebook có tab Chiến dịch và nút Thêm vào chiến dịch để gửi chiến dịch nhắn tin (chưa có chiến dịch kết bạn, mời vào nhóm); tài khoản chưa kết nối thì chiến dịch chờ thay vì báo gửi lỗi.'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Thả cảm xúc tin Zalo giống Zalo: nút ở góc phải dưới tin, bấm là thả 👍 (hoặc cảm xúc vừa thả), mỗi lần bấm +1; giữ chuột hiện thanh 👍 ❤️ 😆 😮 😭 😡 và nút ✕ gỡ hết cảm xúc của mình; bấm ô tổng để xem ai đã thả.'),
          tr('Thả cảm xúc tin Telegram giống Telegram: cảm xúc nằm trong khung tin, ô của mình tô màu, ít người thả thì hiện ảnh đại diện; bấm ô để thả hoặc gỡ; nháy đúp tin hoặc bấm nút để thả cảm xúc nhanh đã chọn trong Telegram; chuột phải → "N cảm xúc" để xem ai thả.'),
          tr('Gợi ý sticker khi soạn tin Zalo và ô tìm sticker chạy từ 1 ký tự (vd "hi", "ok", "cảm ơn") và hiện ra ngay nhờ bảng từ khoá của Zalo có sẵn trong app; trước đây phải gõ từ 3 ký tự rồi chờ mạng.'),
          tr('Telegram và Telegram Bot: gửi nhiều ảnh cùng lúc (chọn nhiều ảnh, dán, kéo thả, chọn từ thư viện, tin nhắn nhanh, chiến dịch, API) thành một album, tối đa 10 ảnh mỗi album, thay vì mỗi ảnh một tin; dùng được trong chủ đề và khi trả lời.'),
          tr('Telegram: chuyển tiếp nhiều ảnh liền nhau thành một album, giữ đúng thứ tự; chú thích đầu tiên đi cùng album, chú thích khác gửi riêng.'),
          tr('Hộp chuyển tiếp tin: ô Tài khoản gửi hiện ảnh đại diện và biểu tượng kênh của từng tài khoản.'),
          tr('Lúc mở app hay tải lại giao diện (vd đổi ngôn ngữ), Zago Care hiện màn hình chờ có thanh chạy và chữ Đang tải giao diện thay cho cửa sổ tối trống; quá 8 giây thì báo đang tải lâu hơn thường lệ. Màn hình chờ theo đúng giao diện sáng / tối đã chọn.'),
          tr('Cài đặt → Nhật ký ghi lúc máy ngủ, thức dậy, mở khoá màn hình, giao diện mất bao lâu để hiện lại và khi phần vẽ giao diện bị lỗi, để dễ tìm nguyên nhân khi app chậm sau khi mở máy.'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Facebook: sửa tin Messenger không về ngay: cầu nối nhận tin được cập nhật theo thay đổi mới của Meta.'),
          tr('Sửa gỡ cảm xúc Zalo trên điện thoại mà Zago Care vẫn hiện; workflow "Khi có cảm xúc" nay nhận đúng cảm xúc Zalo và lọc đúng loại; Telegram Bot gỡ cảm xúc được.'),
          tr('Sửa cửa sổ Zago Care trên Windows đen rất lâu sau khi gập máy hoặc khoá màn hình rồi mở lại: nay giữ nguyên hình đang có và cập nhật ngay khi máy sẵn sàng.'),
          tr('Sửa giao diện chậm phản hồi (thường ngay sau khi mở máy) bị tải lại ngay, mất hội thoại đang mở và hiện cửa sổ trống: nay Zago Care chờ thêm 45 giây, giao diện tự phản hồi lại thì không tải lại.'),
        ],
      },
    ],
  },
  {
    version: '26.11.1',
    date: '11/2026',
    type: 'minor',
    highlights: [
      tr('🌐 Zago Care có tiếng Anh và tiếng Trung: đổi ngôn ngữ ở nút ⋯ trên thanh trên cùng hoặc ngay màn hình đầu tiên, tiếng Việt vẫn là mặc định.'),
      tr('🤖 Workflow chạy đúng hơn, có kho mẫu Telegram Bot: sửa nhiều node Zalo không chạy, trả lời đúng tài khoản nhận tin, gửi lỗi thì báo lỗi; thêm 15 mẫu Bot và chọn được chat, nhóm áp dụng.'),
      tr('🔒 Tra đơn đúng khách: tra đơn KiotViet, Haravan, Sapo, Pancake không còn trả nhầm đơn của khách khác; tạo đơn dùng được địa chỉ mới 2 cấp (34 tỉnh, thành).'),
      tr('📌 Ghim tin Zalo hai chiều: ghim, bỏ ghim trong Zago Care hiện luôn trên Zalo điện thoại.'),
      tr('📋 Nhân bản chiến dịch sang nhiều tài khoản: chọn, tìm trong hàng trăm tài khoản, mỗi tài khoản nhận một bản nháp.'),
      tr('✈️ Telegram ổn định hơn: tài khoản mới đủ tin cuối và giờ, bấm hội thoại không còn nhảy; bot có Mini App hiện nút Open; nhóm thảo luận không còn lưu hàng nghìn tin ghim.'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Giao diện Zago Care có thêm tiếng Anh và tiếng Trung (giản thể): chọn ở nút ⋯ trên thanh trên cùng, Cài đặt → Giao diện, hoặc ngay màn hình đầu tiên khi chưa có tài khoản. Hướng dẫn trong app ở bản tiếng Trung tạm hiện tiếng Anh.'),
          tr('Workflow: trigger nhận tin nhắn (Zalo, Telegram, Facebook) có ô Chat / nhóm áp dụng: Tất cả, Chỉ chat/nhóm đã chọn hoặc Trừ chat/nhóm đã chọn.'),
          tr('Kho mẫu workflow có tab Telegram Bot với 15 mẫu: menu /start và trả lời theo nút, menu nút bấm, trợ lý AI trả lời, chuyển tin khách vào nhóm nhân viên, tra đơn KiotViet bằng /donhang (chỉ nhân viên), tra vận đơn GHN bằng /vandon, chào thành viên mới, duyệt yêu cầu vào nhóm, chặn link rác, báo tiền về và đơn mới, đăng bài buổi sáng, bình chọn hằng tuần, tự rời nhóm do người lạ thêm vào.'),
          tr('Node mới cho Telegram Bot: Duyệt yêu cầu vào nhóm, Bỏ cấm thành viên, Rời nhóm và trigger Khi thành viên vào/rời nhóm. Trigger lệnh có thêm tên lệnh và phần chữ sau lệnh (vd /donhang 0901…). Gửi tin qua Telegram chọn được Bot đã kết nối.'),
          tr('Zalo: ghim, bỏ ghim tin trong Zago Care hiện luôn trên Zalo điện thoại (nhóm và chat riêng). Zalo cho tối đa 3 tin ghim, ghim thêm thì chỉ ghim trong Deplao.'),
          tr('Nhân bản chiến dịch sang nhiều tài khoản cùng lúc: ô Tài khoản nhận bản sao chọn một hay nhiều tài khoản cùng kênh (tìm theo tên, SĐT, UID), mỗi tài khoản nhận một bản nháp. Mã người nhận và mã nhóm chỉ dùng được ở tài khoản gốc, nên tài khoản khác chỉ nhận người nhận có SĐT (Zalo) và cần chọn lại nhóm mời.'),
          tr('Tạo đơn POS trong khung chat: chọn Kiểu địa chỉ Mới (2 cấp, 34 tỉnh/thành từ 01/07/2025, mặc định) hoặc Cũ (3 cấp) cho phần mềm bán hàng, hãng vận chuyển chưa nhận địa chỉ mới.'),
          tr('Ứng dụng (cho người làm ứng dụng): gói Worker khai báo được lịch chạy (Cron Trigger, tối đa 3); Zago Care cài lịch khi đưa ứng dụng lên Cloudflare, việc định kỳ chạy cả khi máy tắt.'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Ảnh có chú thích (mọi kênh) hiện như Telegram: bong bóng rộng theo chữ thay vì co theo ảnh, nên ảnh dọc, ảnh chụp màn hình điện thoại không còn kéo chữ thành cột hẹp. Ảnh hẹp hơn bong bóng một chút thì phóng rộng kín, hẹp hơn nhiều thì nằm giữa, hai bên là chính ảnh làm mờ.'),
          tr('Tích hợp → Tất cả: thẻ nền tảng AI có đủ 8 nền tảng (thêm Mistral, 9Router chạy trên máy, có model miễn phí) và tên model mới nhất.'),
          tr('AI phân loại trả đúng tên danh mục đã khai báo; Rẽ nhánh so khớp không phân biệt hoa thường, khoảng trắng, dấu câu ở hai đầu.'),
          tr('Ngày giờ trong tin workflow gửi khách luôn theo kiểu Việt Nam, không đổi theo ngôn ngữ giao diện; node Định dạng ngày giờ có ô Ngôn ngữ.'),
          tr('Telegram Bot: chọn người nhận của node Gửi tin nhắn, Keyboard từ danh bạ thay vì gõ ID; trigger tin nhắn của Bot có gom tin liên tiếp và thời gian nghỉ giữa hai lần chạy.'),
          tr('Cài mẫu workflow: nút inline của Bot trỏ đúng bước, mỗi lần cài có bộ nút riêng, đường nối nét đứt hiện đủ; hộp cài mẫu chỉ hiện tài khoản đúng kênh của mẫu.'),
          tr('Dữ liệu trigger đầy đủ hơn: Facebook có tên người gửi; sự kiện nhóm Zalo có nhóm, tên và ID thành viên; cảm xúc Zalo có loại hội thoại. Mẫu chào thành viên mới gửi đúng vào nhóm.'),
          tr('Gán nhãn Zalo trong workflow tự gỡ nhãn Zalo cũ của hội thoại (Zalo chỉ cho một nhãn).'),
          tr('Telegram: nhóm thảo luận của kênh chỉ giữ 100 tin ghim mới nhất, ghim và bỏ ghim mới cập nhật ngay không tải lại cả danh sách; bản này tự dọn ghim thừa một lần khi mở app, dữ liệu nhẹ hơn.'),
          tr('Telegram: danh sách hội thoại không còn hiện những người chỉ gặp trong nhóm mà chưa từng nhắn (dòng trống, không có giờ); gõ tìm vẫn ra.'),
          tr('Haravan kết nối được bằng Private Token (API mới của Haravan, khuyên dùng); API Key + Password cũ vẫn dùng được.'),
          tr('KiotViet tự điền Khu vực giao hàng theo tỉnh, thành; GHN tạo đơn đúng với địa chỉ mới; GHTK gửi mã đối tác, tính phí và kiểm tra kết nối theo API mới; Nhanh.vn xem được các trang đơn sau.'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa thẻ trợ lý AI dùng Mistral, 9Router, OpenRouter hiện nhầm là OpenAI (trang Trợ lý AI, tab Tất cả của Tích hợp, Gán theo tài khoản).'),
          tr('Sửa chữ không dấu trong Gợi ý Prompt bằng AI (thông báo, nút Thư viện, Áp dụng, Ràng buộc, Cải thiện prompt…).'),
          tr('Sửa các node Zalo trong workflow không chạy: Thu hồi tin, Tắt / bật thông báo, Thêm / xoá thành viên nhóm, Tạo bình chọn (thời hạn sai đơn vị), Lấy thông tin người dùng, Tìm người dùng theo SĐT (luôn ra ID trống).'),
          tr('Sửa workflow áp dụng nhiều tài khoản luôn trả lời bằng tài khoản đầu tiên dù tin đến tài khoản khác; tài khoản của workflow mất kết nối thì không còn tự gửi bằng tài khoản Zalo khác.'),
          tr('Sửa tin Telegram chạy nhầm workflow Khi nhận tin nhắn của Zalo.'),
          tr('Sửa gửi tin Telegram, Telegram Bot, Facebook bị lỗi mà lịch sử chạy vẫn ghi thành công và các bước sau vẫn chạy; node gửi tin Zalo nay báo số gửi được, số lỗi.'),
          tr('Sửa AI phân loại rồi Rẽ nhánh luôn rơi vào nhánh mặc định khi AI trả kèm dấu câu (vd "Hỏi giá.").'),
          tr('Sửa Telegram Bot trả lời 2 lần khi khách gõ lệnh /...; từ khoá để trống lọc theo chữ "undefined"; node gửi tin để trống nhại lại tin của khách.'),
          tr('Sửa các nhánh của nút inline chạy luôn khi gửi tin có nút: nay chỉ chạy khi khách bấm.'),
          tr('Sửa chuyển tiếp tin Zalo, Facebook trong workflow gửi chuỗi mã (JSON) thay cho ảnh, file, sticker.'),
          tr('Sửa 24 mẫu workflow dùng biến sai (khách nhận "Chào ,", ngày giờ trống, tin theo lịch gửi vào hội thoại rỗng), 3 mẫu Telegram dùng nhãn Zalo và mẫu chào thành viên Telegram.'),
          tr('Sửa Telegram: tài khoản mới đồng bộ thiếu tin cuối và giờ (nhóm, kênh trống dòng xem trước), bấm vào hội thoại thì danh sách nhảy lên xuống; tài khoản đã thêm tự sửa khi mở app.'),
          tr('Sửa Telegram lưu mọi bài của kênh thành tin ghim trong nhóm thảo luận (có tài khoản hơn 1 triệu dòng), làm dữ liệu phình to.'),
          tr('Sửa bot Telegram có Mini App (vd TON Station) không hiện nút Open ở danh sách hội thoại: nay là nút xanh như Telegram, bấm là mở Mini App ngay trong Deplao.'),
          tr('Sửa chữ tin nhắn Telegram trên macOS hiện kiểu chữ có chân, số và khoảng trắng rộng bất thường.'),
          tr('Sửa tải lại cửa sổ (Ctrl+R) làm mất số tin chưa đọc của các tài khoản khác ở thanh bên.'),
          tr('Sửa bấm Bắt đầu chiến dịch bị từ chối mà vẫn báo "Chiến dịch đang chạy": nay báo đúng lý do.'),
        ],
      },
      {
        category: 'security',
        items: [
          tr('Tra đơn theo khách (KiotViet, Haravan, Sapo, Pancake) không còn trả về đơn của khách khác: một số phần mềm bỏ qua bộ lọc khách và trả đơn mới nhất của cả shop, nay Zago Care lọc lại đúng khách nên workflow, trợ lý AI không gửi nhầm tên, địa chỉ, SĐT của người khác.'),
          tr('Node Gửi Email kiểm tra chứng chỉ của máy chủ thư (trước đây bỏ qua, mật khẩu SMTP có thể bị lộ); máy chủ nội bộ tự ký thì bật Bỏ qua kiểm tra chứng chỉ SMTP.'),
          tr('Node Thăng quyền thành viên Telegram bắt buộc nhập User ID (trước đây để trống thì cấp quyền quản trị cho chính người vừa nhắn).'),
        ],
      },
    ],
  },
  {
    version: '26.11.0',
    date: '11/2026',
    type: 'major',
    highlights: [
      tr('⚡ Mượt hơn khi máy bận: mở lại máy sau khi gập không còn đơ; mở hội thoại, tìm tin, xem ảnh không còn làm cả app đứng.'),
      tr('📊 Biết khách đã xem tin chưa: Chiến dịch và Báo cáo có Đã nhận, Đã xem, Đã phản hồi; lọc người đã xem chưa trả lời rồi gửi tiếp ngay.'),
      tr('🛡️ Chiến dịch tự dừng khi lỗi: tài khoản bị chặn, bị giới hạn thì tạm dừng và báo lý do thay vì gửi tiếp cả danh sách; hôm sau tự gửi tiếp nếu bạn muốn.'),
      tr('🌐 Đổi proxy không cần đăng nhập lại: thêm, đổi, bỏ proxy cho tài khoản Zalo, Facebook, Zago Care tự kết nối lại.'),
      tr('✈️ Telegram dùng như app Telegram: Mini App, link t.me và nút bot mở ngay trong Zago Care; có My Documents; bình chọn hiện đúng kết quả.'),
      tr('✅ Tin nhắn thành việc: chuột phải tin → Tạo task; chuông có tab Lịch sắp tới, tới giờ nhắc có thông báo nổi.'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Chiến dịch và Báo cáo có thêm Đã nhận, Đã xem, Đã phản hồi (kèm %): lọc khách đã xem nhưng chưa phản hồi, chưa xem… rồi tạo ngay chiến dịch gửi tiếp cho đúng nhóm đó. Báo cáo → Tin nhắn thêm "Tin gửi đi" theo ngày và theo từng tài khoản.'),
          tr('Chiến dịch Zalo, Telegram có Tự dừng khi lỗi (mặc định Tắt): chọn 3, 5, 10 hoặc 20 liên hệ lỗi liên tiếp; tài khoản bị chặn, bị giới hạn thì chiến dịch tạm dừng, ghi lý do và báo cho bạn. Tick Chỉ tính người lạ (Zalo) để bạn bè, nhóm không tính; tick Mai gửi tiếp để hôm sau tự gửi tiếp từ giờ bắt đầu chạy.'),
          tr('Thêm, đổi hoặc bỏ proxy của tài khoản Zalo, Facebook bất cứ lúc nào, không cần đăng nhập lại: Cài đặt → Tài khoản → dòng Proxy, hoặc tick tài khoản ngay dưới mỗi proxy ở Cài đặt → Proxy. Zago Care thử proxy trước rồi tự kết nối lại tài khoản; sửa hoặc xoá proxy đang dùng thì các tài khoản đó cũng kết nối lại ngay.'),
          tr('Chuột phải tin nhắn → Tạo task: chữ và ảnh của tin thành nội dung task, ngày giờ trong tin thành hạn hoàn thành; chọn nhiều tin cũng tạo được một task.'),
          tr('Chuông thông báo có tab Lịch sắp tới: lịch 7 ngày tới của bạn, đang diễn ra, còn bao lâu, mốc nhắc của từng lịch. Tới mốc nhắc trước mà đang dùng app thì có thêm thông báo nổi.'),
          tr('Menu nút Gợi ý AI có thêm: đổi trợ lý gợi ý của tài khoản (vd trợ lý A sang B, kèm model đang dùng), chọn hội thoại được gợi ý (Cá nhân, Nhóm; Telegram thêm Chủ đề, Kênh, Bot) và số câu gợi ý (mặc định 3). Các câu gợi ý chia đều bề ngang khung chat.'),
          tr('Mini App của bot Telegram mở ngay trong Zago Care như Telegram: tự đăng nhập bằng tài khoản Telegram, có nút của Mini App, phóng to và thu gọn được.'),
          tr('Nút "Đăng nhập bằng Telegram" của bot: hỏi bạn rồi mở trang đã đăng nhập sẵn bằng trình duyệt của máy.'),
          tr('Link Telegram (t.me) trong tin, nút bot và Mini App mở ngay trong Zago Care: chat, nhóm, kênh, đúng tin nhắn, Mini App; link bot có mã thì hỏi Bắt đầu.'),
          tr('Nút của bot Telegram (không phải link) bấm được: hiện câu trả lời của bot, nút sao chép thì chép luôn.'),
          tr('Link Telegram có chữ soạn sẵn thì điền sẵn vào ô soạn tin; link chia sẻ (t.me/share) cho chọn hội thoại rồi điền sẵn.'),
          tr('Telegram có My Documents (Tin nhắn đã lưu) ghim ở đầu như Zalo, tải đủ tin cũ; chuột phải vào tin → Lưu vào My Documents.'),
          tr('Gộp trang: My Documents của mọi tài khoản gộp thành 1 dòng ở đầu, bấm vào rồi chọn tài khoản như chọn chủ đề nhóm.'),
          tr('Bấm link nhóm Zalo trong tin: đã vào nhóm thì mở hội thoại luôn, chưa thì xem trước rồi Tham gia.'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Mở lại máy sau khi tắt màn hình, gập máy không còn đơ, ổ đĩa không còn lên 100 %: Đồng bộ dữ liệu chờ vài phút sau khi máy thức dậy, chỉ chụp lại bản gốc khi máy rảnh và đang cắm sạc (máy ngủ giữa chừng thì dừng, chụp lại sau). "Đồng bộ ngay" vẫn chạy luôn.'),
          tr('Mở hội thoại, tìm tin, xem ảnh, file và danh sách hội thoại không còn làm cả app đứng khi ổ đĩa chậm: phần đọc dữ liệu chạy ở luồng riêng.'),
          tr('App mượt hơn khi ổ đĩa bận (máy thiếu RAM, app khác đọc ghi nhiều): lưu ảnh, video, file tải về và mở ảnh, video trong khung chat không còn làm cả app khựng.'),
          tr('Máy vừa thức dậy: Telegram bù tin từng tài khoản lần lượt (tài khoản đang mở hội thoại trước), không còn tất cả cùng lúc.'),
          tr('Đồng bộ ảnh & file: lượt quét toàn bộ (7 ngày một lần) chỉ chạy khi máy rảnh, bạn quay lại dùng máy thì tạm dừng.'),
          tr('Cửa sổ Zago Care ẩn hoặc thu nhỏ từ 2 phút thì nhả bộ đệm ảnh không còn dùng. Nhật ký ghi RAM của từng phần Zago Care mỗi 30 phút.'),
          tr('Gợi ý AI trên ô soạn tin không còn làm khung chat nhảy: chỉ hiện khi đã có gợi ý, lúc đang gợi ý chỉ có vòng xoay nhỏ ở nút AI (gọi AI lỗi thì ngôi sao ở nút chuyển đỏ); mở lại hội thoại cũ hiện ngay gợi ý đã có, không gọi AI lại. Thanh gợi ý và menu dùng màu theo giao diện sáng / tối.'),
          tr('Cài đặt → Nhân viên làm lại thành một trang dễ hiểu: công tắc Cho nhân viên kết nối kèm địa chỉ để sao chép, mỗi nhân viên một thẻ có dòng Tài khoản chat (kèm ảnh tài khoản), Quyền dùng, Nhóm, Hồ sơ & mật khẩu chỉnh ngay tại chỗ; nhóm chọn hoặc tạo nhanh ngay lúc thêm nhân viên; thêm xong có sẵn tin gửi thông tin đăng nhập.'),
          tr('Cài đặt → Tài khoản hiện số điện thoại của từng tài khoản và có ô tìm nhanh theo tên, UID, SĐT.'),
          tr('Ô chọn tài khoản cùng một kiểu ở mọi nơi (Cài đặt → Thông báo, CRM, đồng bộ tin cũ, sao chép nhãn và tin nhắn nhanh): có ảnh tài khoản, kênh, SĐT, chia theo Zalo, Facebook, Telegram.'),
          tr('Ảnh Zalo máy Boss chưa lưu (tin đồng bộ lịch sử, Boss tắt máy lúc nhận) tự lưu về máy Boss khi mở xem; máy nhân viên xem ảnh từ máy Boss nên link Zalo hết hạn vẫn còn ảnh, chuột phải → Mở trong thư mục dùng được ngay.'),
          tr('Link tin trong nhóm Telegram có chủ đề mở đúng chủ đề, đúng tin.'),
          tr('Bấm @tên kênh hoặc nhóm trong tin Telegram mở luôn kênh, nhóm đó.'),
          tr('Dòng "Chuyển tiếp từ" của tin Telegram dễ đọc hơn ở giao diện sáng và tối: chữ phụ màu xám, tên nguồn có màu riêng, tên dài không bị ngắt giữa chừng.'),
          tr('Nút link của bot Telegram và link tải bản mới mở bằng trình duyệt của máy (giữ đăng nhập) thay cho cửa sổ trống trong app.'),
          tr('Task Manager, danh sách ứng dụng khởi động và trình trộn âm lượng hiện tên ngắn "Zago Care" thay cho cả câu mô tả.'),
          tr('Cài đặt → Internet & Đám mây đổi tên thành Internet & Cloud.'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa trang ứng dụng trắng trơn, không mở được ở bản 26.10.4.'),
          tr('Sửa trang web trong Trình duyệt nội bộ và Mini App của bot Telegram không chạy ở bản cài.'),
          tr('Sửa thẻ tài khoản ngân hàng nhận qua Zalo bị trắng ở bản cài.'),
          tr('Sửa Mini App mở từ nút trong tin của bot không nhận ra tài khoản Telegram.'),
          tr('Sửa mở app hoặc đổi sang workspace nhân viên trên cùng máy làm Telegram, Facebook, workflow, API, plugin của workspace chính ngừng chạy hoặc lưu sai chỗ.'),
          tr('Sửa máy vừa là Boss vừa mở workspace Nhân viên: thao tác của nhân viên (nhãn, ghi chú, tải ảnh…) lưu nhầm vào dữ liệu của workspace Nhân viên thay vì máy Boss.'),
          tr('Sửa máy nhân viên: ảnh nháy liên tục, sticker hiện "[Sticker]", không mở hay lưu được file (xls, xlsx…); nay mở, lưu được cả file có # hoặc % trong tên.'),
          tr('Sửa "Lưu về máy" file chưa tải về báo lỗi "zaloId required".'),
          tr('Sửa ô tìm tài khoản ở Dashboard gõ tên không lọc được: nay tìm theo tên (không dấu), UID, SĐT.'),
          tr('Sửa đăng nhập Zalo bằng QR: mã dùng được đủ 100 giây, đóng cửa sổ lúc đang xác nhận trên điện thoại vẫn thêm được tài khoản; từ chối hoặc gặp lỗi thì báo rõ, không còn đứng mãi ở "Đang xác nhận".'),
          tr('Sửa sticker Telegram chờ mãi hoặc hiện "[Sticker]": tin cũ và bình luận kênh tự tải sticker về; không phát được thì tự thử lại, tải lại file, vẫn lỗi thì hiện emoji và nút tải lại.'),
          tr('Sửa hội thoại Telegram, Facebook bị coi là Zalo (vd My Documents, hội thoại ghim nằm cuối danh sách): tự sửa khi mở app, mở đúng kênh, gửi tin đúng.'),
          tr('Sửa bot Telegram mất kết nối không rõ lý do khi nơi khác (vd OpenClaw) cũng nhận tin của bot: nay báo rõ, tắt nơi đó rồi bấm Kết nối lại.'),
          tr('Sửa bình chọn Telegram đứng ở "0 lượt bình chọn": nay hiện đúng kết quả như Telegram và tự cập nhật khi đang xem hội thoại.'),
          tr('Sửa trả lời video, sticker, tin thoại, file… ở Telegram hiện "[Tin nhắn]" trong khung trích dẫn: nay đúng loại tin (video có ảnh bìa, sticker có emoji, file có tên), cả dòng Trả lời trên ô soạn tin.'),
          tr('Sửa link có ngoặc ở giữa (vd link Shopee) chỉ bấm được nửa đầu; dấu chấm, phẩy, ngoặc đóng ngay sau link không còn dính vào link.'),
          tr('Sửa tin đã sửa rồi thu hồi: "Xem nội dung cũ" hiện thành cột hẹp bên cạnh, nay nằm ngay dưới tin.'),
          tr('Sửa chiến dịch kết bạn, mời vào nhóm thử ngay liên hệ kế sau 5 giây khi lượt trước lỗi: nay chờ đủ giãn cách như lượt gửi được.'),
          tr('Sửa chữ và biểu tượng trên nút xanh ở giao diện sáng bị tối khó nhìn (thêm tài khoản, tìm trong CRM, Bật thông báo / Ghim ở thông tin hội thoại, biểu cảm): nay màu trắng.'),
          tr('Sửa mục Khởi động cùng máy (Cài đặt → Thông báo): hai công tắc dính vào nhau, nay xếp dọc như các mục khác.'),
        ],
      },
      {
        category: 'security',
        items: [
          tr('Quét thành viên nhóm ẩn Zalo hỏi bạn đồng ý trước khi gửi phiên đăng nhập Zalo (cookie) lên máy chủ Deplao. Mặc định tắt, bật / tắt ở CRM → Nhóm → Quét thành viên; không đồng ý thì không gửi gì.'),
          tr('Thẻ tài khoản ngân hàng Zalo chỉ tải từ máy chủ Zalo và hiện trong khung tách biệt, không chạy mã.'),
          tr('Cửa sổ Zago Care chỉ hiện giao diện Zago Care: link web luôn mở bằng trình duyệt của máy, không mở trong cửa sổ app.'),
          tr('Chỉ mở ra ngoài link web và email; chặn các loại link có thể chạy chương trình trên máy.'),
          tr('Lưu ảnh Zalo về máy chỉ tải từ máy chủ Zalo; phiên đăng nhập Zalo không gửi kèm cho trang khác.'),
        ],
      },
    ],
  },
  {
    version: '26.10.4',
    date: '10/2026',
    type: 'minor',
    highlights: [
      tr('👁️ Đọc trên điện thoại là Zago Care hết chưa đọc: đọc tin Zalo trên điện thoại hoặc Zalo PC thì số chưa đọc trong Zago Care tự mất.'),
      tr('🔄 Cài bản mới không cần tắt bản cũ: Zago Care cũ đang chạy ngầm tự thoát để mở bản mới.'),
      tr('🖥️ Tự mở cùng máy tính: bật máy là Zago Care chạy ngầm ở khay, không lỡ tin nhắn. Tắt được ở Cài đặt → Thông báo.'),
      tr('📲 Báo việc qua Zalo: nhân viên nhận tin Zalo khi được giao việc, task sắp đến hạn, có đơn nghỉ phép. Bật ở Quản lý công việc → Cài đặt.'),
      tr('⚙️ Cài đặt gọn, dễ tìm: các mục chia 4 nhóm, mọi trang cùng một kiểu, chữ ngắn hơn.'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Zalo: đọc tin trên điện thoại hoặc Zalo PC thì Zago Care tự bỏ số chưa đọc của hội thoại (sau khoảng 1 giây, cả chat riêng lẫn nhóm); có tin mới tới sau lúc đọc thì chỉ còn đúng số tin mới đó. Trước đây đọc ở máy khác, Zago Care vẫn hiện chưa đọc.'),
          tr('Tự mở Zago Care khi bật máy (Windows, macOS, Linux), bật sẵn cho mọi máy kể cả máy cập nhật từ bản cũ: tự mở thì chạy ngầm ở khay và báo "Zago Care đã mở cùng máy", vẫn nhận tin và thông báo. Tắt hoặc cho hiện cửa sổ ở Cài đặt → Thông báo → Khởi động cùng máy (lưu theo từng máy). Đã tắt Zago Care ở Task Manager / Mục đăng nhập của hệ điều hành thì Zago Care không tự bật lại.'),
          tr('Quản lý công việc → Cài đặt (chủ và admin): Thông báo qua Zalo. Chọn một tài khoản Zalo của cửa hàng và loại thông báo (được giao task, task sắp đến hạn / quá hạn, mời lịch, nhắc lịch, đơn nghỉ phép, kết quả duyệt nghỉ, ghi chú được chia sẻ); nhân viên nhận tin Zalo theo SĐT trong Nhân sự (thêm / sửa SĐT ngay tại đó). Gửi lần lượt cách nhau 5 - 10 giây, mỗi người tối đa 30 tin/ngày; có Gửi thử và danh sách tin gửi gần đây, lỗi ghi rõ (vd SĐT chưa có Zalo, cần kết bạn).'),
          tr('Ứng dụng có quyền Cloudflare (vd FinTrack) gắn được tên miền riêng ngay trong ứng dụng, không cần vào Cloudflare: chọn tên con trên tên miền đã kết nối, Zago Care hỏi bạn trước khi tạo. Chỉ tạo tên con mới, không đè bản ghi DNS đang có.'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Hội thoại lớn mượt hơn: mỗi lần Zalo, Telegram, Facebook báo đã nhận / đã xem (dấu ✓✓), app tìm tin nhanh hơn hàng trăm lần, không còn khựng ở hội thoại khoảng 100 nghìn tin.'),
          tr('Nhóm forum Telegram lớn: mở hoặc cuộn một topic nhanh hơn hàng trăm lần (trước đây khựng tới nửa giây mỗi lần). Mục Tin đánh dấu và danh sách thành viên nhóm lớn cũng mở nhanh hơn.'),
          tr('Danh sách chủ đề của nhóm forum Telegram giống Telegram: biểu tượng chủ đề, "người gửi: tin mới nhất", giờ của tin mới nhất (trước đây hiện ngày tạo chủ đề nên thứ tự sai), số chưa đọc đầy đủ, chủ đề ghim ở đầu, có tin mới là cập nhật ngay.'),
          tr('Thả cảm xúc: 6 cảm xúc hiện sẵn cùng thứ tự ở Zalo, Facebook, Telegram (tim, haha, wow, buồn, phẫn nộ, thích). Telegram không có 😮 nên dùng 😱.'),
          tr('Thông báo công việc dễ đọc hơn: giờ dạng "09:00 31/10" thay cho dạng tuỳ máy, ghi tên người giao việc / người xin nghỉ thay cho mã nhân viên, đơn nghỉ ghi loại nghỉ và lý do. Giao lại task cho người khác thì người mới được giao cũng nhận thông báo (trước đây chỉ khi tạo task).'),
          tr('Cài đặt gọn, dễ tìm hơn: các mục chia 4 nhóm, mọi trang cùng một kiểu, chữ ngắn hơn. Giao diện có thêm chỉnh cỡ chữ; Bảo mật mở từng việc ngay tại chỗ; mỗi proxy ghi luôn tài khoản đang dùng; Lưu trữ chỉ nhắc chuyển ổ khi dữ liệu đang ở ổ C:; hộp xoá tài khoản mặc định giữ lại dữ liệu trên máy.'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa ảnh Zalo hay báo "Không tải được ảnh" dù ảnh vẫn còn trên Zalo, phải bấm Thử tải lại mới hiện: nay ảnh hiện thẳng từ Zalo khi chưa tải được về máy, tự thử lại khi có mạng lại, một ảnh không còn bị tải trùng nhiều lần.'),
          tr('Sửa cài bản mới khi Zago Care cũ còn chạy ngầm (nút X chỉ ẩn xuống khay): bấm mở bản mới không thấy gì tới khi tắt hẳn bản cũ. Nay bản cũ tự thoát và mở bản mới (Linux .deb, AppImage, macOS).'),
          tr('Sửa thanh thả cảm xúc bị che mất cảm xúc cuối (nhất là khi tăng cỡ chữ của app): nay luôn hiện trọn từng cảm xúc.'),
          tr('Sửa tin có nút của Trang Facebook (vd chọn dịch vụ, đặt hàng) hiện "File đính kèm không hiển thị": nay hiện đủ chữ và nút như Messenger.'),
          tr('Sửa tin Facebook bị tính 2 lần (chưa đọc, thông báo, workflow, sự kiện API) vì Facebook gửi mỗi tin qua 2 kết nối. Cảm xúc thả 1 lần không còn hiện "2", tin bị thu hồi giữ được nội dung gốc.'),
          tr('Sửa chat Facebook mã hoá bỏ sót cảm xúc, sửa tin, thu hồi tới ngay sau tin (trong 5 giây); thu hồi nhanh không còn làm kết nối mã hoá khởi động lại.'),
        ],
      },
    ],
  },
  {
    version: '26.10.3',
    date: '10/2026',
    type: 'minor',
    highlights: [
      tr('🔔 Thông báo tin nhắn ngay trong app: tin mới hiện ở góc trên bên phải (ảnh và tên tài khoản, tên hội thoại, tin 2 dòng), bấm để mở hội thoại; bật / tắt theo từng tài khoản hoặc tất cả ở chuông thông báo trên thanh tiêu đề.'),
      tr('📅 Tin nhắn thành lịch hẹn: tin có ngày giờ ("mai 9h", "20 phút nữa", "thứ 6") hiện nút Tạo lịch hẹn ngay dưới tin như Zalo, hoặc chuột phải → Thêm vào lịch; ngày giờ điền sẵn, nội dung tin thành ghi chú. Nhắc trước: chuông trên thanh tiêu đề rung "15 phút nữa tới lịch hẹn"; tới giờ có popup như nhắc hẹn Zalo, bấm là về đúng tin.'),
      tr('🟢 Zalo như app Zalo: trạng thái truy cập của khách, tự xoá tin nhắn (cả tin gửi từ Zago Care), ẩn hội thoại bằng mã PIN; Zago Care vẫn giữ mọi tin trên máy.'),
      tr('🛍️ Gửi sản phẩm cho tài khoản Zalo Business — chọn từ danh mục, quản lý danh mục và sản phẩm ngay trong app.'),
      tr('🔐 Cài đặt → Tài khoản gọn hơn — cài đặt của từng tài khoản hiện ngay dưới dòng tài khoản: Tự động xoá media, Quyền riêng tư Zalo (ai được nhắn tin / gọi điện, trạng thái truy cập, "Đã xem"…), Hội thoại ẩn.'),
      tr('💬 Lọc "Chưa trả lời" và theo khoảng ngày — tìm nhanh khách đang chờ phản hồi; đánh dấu đã trả lời từng hội thoại hoặc hàng loạt mà không cần gửi tin; thư mục "Khác (lưu trữ)" rõ ràng hơn.'),
      tr('⚡ Tìm kiếm nhanh hơn hẳn — tìm tin nhắn không còn làm đứng app với tài khoản nhiều tin, tìm được khi đang gõ dở, gõ không dấu khớp cả chữ đ.'),
      tr('👁️ Đã đọc đồng bộ khi đang chat — tin mới trong hội thoại đang mở được báo đã đọc lên Zalo, Facebook, Telegram như app gốc; điện thoại và khách không còn thấy chưa đọc.'),
      tr('🕒 Tin Telegram đúng thứ tự — giờ tin gửi lấy theo server Telegram, máy tính lệch giờ không còn xếp tin của bạn sau câu trả lời của khách.'),
      tr('📥 Ảnh, video Telegram tải hội thoại đang mở trước — mở app vào hội thoại là xem được ngay, tin mới nhất có file trước, không phải chờ tải bù các hội thoại khác.'),
      tr('🧾 Tin Telegram định dạng mới hiện đầy đủ — tiêu đề, danh sách, trích dẫn, bảng, ảnh và video thật trong tin, danh sách việc cần làm; tin cũ đã lưu thành "chưa hỗ trợ" tự sửa ở nền sau khi mở app.'),
      tr('📢 Kênh Telegram như app Telegram — bài đăng rộng như Telegram (ảnh dọc không còn bóp chữ), lượt xem và số bình luận khớp Telegram, bấm "N bình luận" mở bình luận ngay trong khung chat để đọc, viết, trả lời; quay lại đúng bài đang xem.'),
      tr('🚀 Mở app mượt hơn — vào hội thoại lớn có nhiều trích dẫn không còn làm app đứng hơn 10 giây; mở lại app sau 1 ngày không còn giật khi Telegram tải bù tin cũ (hội thoại đang mở được bù trước); Đồng bộ dữ liệu tự động chờ 5 phút sau khi mở app; Nhật ký ghi "[Hiệu năng]" khi app bận để dễ tìm nguyên nhân.'),
      tr('🧩 Ứng dụng làm được nhiều hơn — tự triển khai Worker + cơ sở dữ liệu D1 lên Cloudflare của bạn, tải file và ghi âm qua SDK, dùng micro, chọn trợ lý AI trong node workflow.'),
      tr('🛠️ Sửa lỗi — tin Zalo bị nhân đôi, kéo ảnh từ web vào khung chat, trạng thái đã trả lời, bộ lọc trên máy nhân viên, chat Facebook mã hoá đầu cuối, tin vừa xem bị tính đã đọc, nhãn kênh Telegram, nhãn Zalo Business, tìm bạn bè qua API.'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Quản lý công việc từ tin nhắn: tin chữ có ngày giờ sắp tới hiện nút "Tạo lịch hẹn" ngay dưới tin (như Zalo), bấm là điền sẵn ngày giờ theo tin (tin chỉ có ngày thì bạn chọn giờ), nút tự ẩn khi đã qua giờ; chuột phải một tin → Thêm vào lịch / Lưu vào ghi chú; chọn nhiều tin (Chọn tin nhắn) thì thanh dưới có Thêm vào lịch / Lưu ghi chú. Lịch điền sẵn: tiêu đề lấy từ tin (bỏ phần ngày giờ và từ đệm như "nhé cả nhà"), ngày giờ đọc trong tin, tính từ lúc tin được gửi ("mai 9h", "9h30 sáng mai", "chiều nay 3h", "thứ 6 7h tối", "thứ 2 tuần sau", "20/11 14:00", "ngày 5 tháng 12", "mùng 5 tháng sau", "cuối tuần", "20 phút nữa", "1 tiếng rưỡi nữa", "9h kém 15", "7h30ph", "8pm", gõ không dấu cũng được; giờ 1 - 5 không kèm buổi hiểu là buổi chiều, "hẹn 8h nhé" gửi buổi tối là 20:00 tối đó; không nhầm tên người ("Mai Dũng", "chị Mai", "Mai ơi"), "hoa mai", "mai mốt", "trong 2h", "lần thứ hai", "ngày 3 lần", "24/7", địa chỉ "số 12/3"; giờ mở cửa, lịch lặp hằng ngày không hiện nút), loại Cuộc họp khi tin có chữ "họp", nhắc 15 phút trước + đúng giờ, ghi chú là nội dung các tin kèm người gửi, giờ gửi và hội thoại; lịch gắn với hội thoại và đúng tin đó. Tới giờ nhắc: popup "Đến giờ hẹn!" như nhắc hẹn Zalo (có nhạc, ghi chú, Mở hội thoại nhảy tới đúng tin; lịch không gắn hội thoại có Xem lịch), app ở nền thì thêm popup Windows / macOS và nháy taskbar, nhiều lời nhắc cùng lúc hiện lần lượt; lịch đã qua lâu (máy tắt lúc tới giờ) chỉ báo nhẹ "Đã lỡ lịch". Chi tiết lịch ở Quản lý công việc → Lịch có nút Mở hội thoại.'),
          tr('Nhắc lịch trước giờ hẹn: tạo / sửa lịch (Quản lý công việc → Lịch, Thêm lịch hẹn nhanh, từ tin nhắn) chọn nhiều mốc nhắc: Đúng giờ, 5 phút, 15 phút, 30 phút, 1 giờ, 1 ngày (mặc định 15 phút + đúng giờ). Tới mốc nhắc trước, chuông trên thanh tiêu đề rung và đếm ngược "15 phút nữa tới lịch hẹn" tới giờ hẹn; thông báo nằm trong chuông như thông báo thường, bấm vào là đã đọc và mở hội thoại của lịch (không có thì mở Lịch); app ở nền thì thêm popup Windows / macOS. Người được mời cũng nhận (trừ người đã từ chối); sửa giờ hẹn thì nhắc lại theo giờ mới, mốc đã qua không nhắc lại; máy tắt qua nhiều mốc thì chỉ báo mốc gần giờ hẹn nhất.'),
          tr('Thông báo tin nhắn trong app:tin mới của mọi tài khoản (Zalo, Facebook, Telegram) hiện thành thẻ ở góc trên bên phải, dưới thanh tiêu đề: ảnh và tên tài khoản (page) nhận tin, tên hội thoại, người gửi và nội dung tối đa 2 dòng (dài hơn thì "…"); bấm thẻ để mở đúng hội thoại, ✕ để tắt nhanh, rê chuột để giữ lại. Mỗi thẻ hiện 2 giây, tối đa 3 thẻ (tin mới đẩy thẻ cũ nhất ra ngay), nhiều tin của cùng hội thoại gộp vào một thẻ có số đếm nên tin tới dồn dập không làm rối màn hình. Không hiện với hội thoại đã tắt thông báo, ở thư mục Khác, hội thoại ẩn, hội thoại đang mở, tin của mình, tin tải lại hoặc đồng bộ lại; khoá app thì không hiện. Bật / tắt theo từng tài khoản hoặc cho tất cả tài khoản (áp dụng cả tài khoản thêm sau) ở chuông thông báo trên thanh tiêu đề (bấm ⚙), Cài đặt → Thông báo, và ngay dưới mỗi tài khoản ở Cài đặt → Tài khoản. Đang dùng app thì thẻ này thay cho popup của Windows / macOS (không báo 2 lần); app ở nền thì vẫn dùng popup như cũ.'),
          tr('Zalo: xem trạng thái truy cập của khách ("Trực tuyến", "Truy cập 14:05", "Đã ẩn trạng thái truy cập") khi bấm avatar trên đầu khung chat hoặc mở chi tiết hội thoại 1:1; dòng trạng thái dưới tên trên đầu khung chat nhắc lại trạng thái đã biết.'),
          tr('Zalo: tự xoá tin nhắn (Tắt / 1 / 7 / 14 ngày) trong chi tiết hội thoại và Quản lý nhóm, đồng bộ với Zalo; tin gửi từ Zago Care vào hội thoại đang bật (chữ, ảnh, file, link, video, ghi âm, danh thiếp — trừ sticker; cả workflow, chiến dịch, API) cũng tự xoá trên Zalo như gửi từ app Zalo. Zago Care vẫn giữ nguyên tin trên máy — đồng hồ cạnh tên hội thoại và cạnh giờ tin có hẹn tự xoá; tin đã quá hạn có đồng hồ gạch chéo và nhãn "(đã tự xoá trên Zalo)" thay vì "đã thu hồi".'),
          tr('Zalo: ẩn hội thoại bằng mã PIN như app Zalo — chuột phải → Ẩn hội thoại; kính lúp của ô tìm kiếm chuyển đỏ khi có hội thoại ẩn, gõ đúng 4 số PIN vào ô tìm kiếm thì danh sách chỉ còn các hội thoại ẩn (bấm kính lúp đỏ hoặc ✕ ở dòng "Hội thoại ẩn" để ẩn lại); tự ẩn lại khi khoá app, đổi tài khoản hoặc 5 phút không thao tác; hội thoại ẩn không kêu, không thông báo, không tính chưa đọc; quên mã PIN: Cài đặt → Tài khoản → Quyền riêng tư Zalo → "Quên mã PIN? Đặt lại" (hỏi 2 lần, khoá màn hình đang bật thì nhập lại mật khẩu — Zalo có thể xoá tin của các hội thoại đang ẩn trên điện thoại, Zago Care vẫn giữ); đổi / xoá mã PIN trên điện thoại thì bấm kính lúp đỏ để đọc lại từ Zalo — xoá PIN thì các hội thoại hiện lại.'),
          tr('Zalo Business: nút "Gửi sản phẩm" trên thanh soạn tin — chọn danh mục và sản phẩm (gửi nhiều thì cách nhau 2 giây); quản lý danh mục, sản phẩm với tối đa 5 ảnh.'),
          tr('Cài đặt → Tài khoản, ngay dưới mỗi tài khoản Zalo: Quyền riêng tư Zalo (ngày sinh, trạng thái truy cập, "Đã xem", ai được nhắn tin / gọi điện — hỏi lại trước khi chuyển sang Chỉ bạn bè, nguồn kết bạn) và Hội thoại ẩn (đặt / đổi / đặt lại mã PIN).'),
          tr('Public API: trạng thái truy cập, tự xoá tin nhắn, quyền riêng tư Zalo và danh mục sản phẩm Zalo Business (13 thao tác mới trong tài liệu API; thêm / sửa sản phẩm nhận ảnh mới qua photo_files — file đã upload, thư viện media hoặc link).'),
          tr('Ứng dụng (Công cụ → Ứng dụng, API & Webhook): quyền mới "Triển khai Worker và cơ sở dữ liệu D1" — ứng dụng tự dựng Worker + D1 trên tài khoản Cloudflare đã kết nối trong Zago Care, chỉ với tài nguyên mang tên của ứng dụng; token Cloudflare không bao giờ đưa cho ứng dụng. Cài đặt → Internet & Đám mây hiện thêm dòng "Worker, D1 (cho ứng dụng)" — quyền không bắt buộc (Workers Scripts · Edit, D1 · Edit), thiếu thì không tính là lỗi kết nối.'),
          tr('Ứng dụng: tải file của tin nhắn và thư viện media qua SDK (cả ghi âm Zalo, tối đa 25 MB); http.fetch đọc được file nhị phân; quyền mới "Dùng micro trong giao diện ứng dụng" và hiện ảnh từ nguồn ứng dụng khai báo (vd ảnh đại diện Zalo); node workflow của ứng dụng có ô chọn trợ lý AI ("để trống" = ứng dụng tự chọn).'),
          tr('Public API: GET /ai/assistants/options (danh sách trợ lý để chọn — chỉ tên, nền tảng, model; không prompt, không key); /ai/chat thêm raw_system (gửi đúng messages, không ghép prompt / tri thức của trợ lý) và nhận tin dài tới 100.000 ký tự; tải file của tin nay gồm cả ghi âm Zalo (tự tải về máy nếu chưa có).'),
          tr('Danh sách hội thoại, menu ⋮: lọc "Chưa trả lời" (hội thoại 1:1 mà tin cuối là của khách — đã đọc hay chưa đều tính) và lọc theo khoảng ngày của tin cuối (chọn Từ – Đến ngày), dùng kèm các bộ lọc khác; dòng bộ lọc đang bật có nút ✕ và số hội thoại.'),
          tr('Đánh dấu đã trả lời không cần gửi tin: chuột phải một hội thoại (Đánh dấu đã trả lời / chưa trả lời) hoặc hàng loạt ở menu ⋮ → Đánh dấu đã trả lời hàng loạt (chọn thời gian tin cuối, xem trước số hội thoại như Tự động đánh dấu đã đọc); khách nhắn tiếp thì tự chuyển lại Chưa trả lời; máy nhân viên cũng thấy.'),
          tr('Telegram, kênh có nhóm thảo luận: bấm thanh "N bình luận" / "Để lại bình luận" dưới bài để mở phần bình luận ngay trong khung chat như Telegram — mở đúng chỗ như Telegram (chưa đọc lần nào: từ bình luận đầu tiên, bài gốc ở trên; có bình luận mới: ngay vạch "Bình luận chưa đọc"; đã đọc hết: mới nhất), cuộn lên / xuống tự tải thêm, nút ↓ về bình luận mới nhất; bình luận đã xem được báo đã đọc lên Telegram, thanh bình luận dưới bài có chấm xanh khi có bình luận mới; ảnh đại diện và tên màu người bình luận (cả kênh tự bình luận, quản trị viên ẩn danh), bấm ảnh / tên để xem hồ sơ như trong nhóm, trả lời bình luận khác có trích dẫn; ô bình luận chính là ô soạn tin của khung chat — gửi chữ, ảnh, video, tệp, ghi âm, sticker, GIF, @nhắc tên, tin nhắn nhanh, dán / kéo thả ảnh, trả lời từng bình luận; thả cảm xúc y như khung chat (nút ở góc dưới bong bóng, giữ chuột là mở, bấm chip xem ai đã thả); chưa tham gia nhóm thảo luận thì bình luận không làm nhóm hiện trong danh sách hội thoại (như Telegram); nhóm bắt buộc tham gia thì có nút Tham gia / Gửi yêu cầu tham gia; bình luận mới tự hiện (30 giây / lần); Esc hoặc ‹ để quay lại kênh đúng chỗ đang xem.'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Thư mục "Khác" đổi tên thành "Khác (lưu trữ)" (biểu tượng hộp lưu trữ, giải thích rõ: không âm thanh, không thông báo, không tính chưa đọc; Telegram đã lưu trữ cũng ở đây); đang xem thì có nhãn "Khác (lưu trữ)" + ✕ để về danh sách chính; "Chuyển về Chính" đổi thành "Đưa về danh sách chính".'),
          tr('Tìm kiếm ở danh sách hội thoại nhanh hơn hẳn: tìm tin nhắn không còn quét cả kho tin (trước đây gõ sai hoặc từ hiếm làm cả app đứng tới hàng chục giây với tài khoản nhiều tin), tìm được khi đang gõ dở ("xin ch" ra "xin chào"), gõ không dấu khớp cả chữ đ ("don hang" ra "Đơn hàng", "duc" ra "Đức"); lọc danh bạ khi gõ nhanh hơn khoảng 70 lần; từ 2 ký tự trở lên mới tìm trong tin nhắn.'),
          tr('Mở app mượt hơn khi bật Đồng bộ dữ liệu: 5 phút đầu sau khi mở app không chạy đồng bộ tự động (trước đây có lần chụp lại bản gốc DB ngay lúc mở — DB 2,7 GB mất khoảng 1,5 phút CPU / ổ đĩa, đúng lúc giao diện đang dựng và các kênh đang đồng bộ bù); "Đồng bộ ngay" và đổi phạm vi / kho vẫn chạy ngay. Cài đặt → Nhật ký ghi "[Hiệu năng]" khi app bận liền từ 1 giây (luồng chính, IPC nào, hay giao diện) để tìm nguyên nhân khi app đứng.'),
          tr('Mở hội thoại có nhiều trích dẫn (nhất là nhóm / kênh Telegram lớn) không còn làm app đứng: tìm tin gốc của trích dẫn trước đây quét cả hội thoại (khoảng 0,4 giây mỗi trích dẫn ở hội thoại 100 nghìn tin — lúc mở app cộng lại hơn 10 giây), nay gần như tức thì; thả cảm xúc, thu hồi, xoá tin ở hội thoại lớn cũng nhanh hơn.'),
          tr('Mở lại app sau thời gian dài (vd 1 ngày) không còn giật, đứng từng lúc khi Telegram tải bù tin cũ: hội thoại đang mở được bù trước, việc bù tin chạy theo nhịp để nhường máy cho thao tác của bạn, danh sách hội thoại cập nhật theo lô thay vì từng tin. Kiểm tra tin mới của kênh lớn không còn quét cả kênh (trước đây app đứng 1 - 2 giây mỗi 30 - 45 giây, nay vài chục mili giây); ảnh đại diện thành viên mà Telegram không cho tải không còn bị thử lại liên tục.'),
          tr('Cài đặt → Tài khoản: cài đặt riêng của từng tài khoản hiện ngay dưới dòng tài khoản kèm trạng thái hiện tại (Tự động xoá media: Tắt hoặc Bật · xoá media cũ hơn N ngày; Zalo thêm Quyền riêng tư Zalo, Hội thoại ẩn) — bấm dòng nào mở ngay bên dưới, không còn giấu sau nút bánh răng.'),
          tr('Telegram: ảnh, video, file của hội thoại đang mở tải trước, tin mới nhất trước — trước đây tải theo thứ tự xếp hàng nên lúc mở app phải chờ tải bù tin cũ của mọi hội thoại khác, tin mới nhất lại có file sau cùng. Bấm tải video thì tải ngay sau lượt đang chạy; video lớn của hội thoại khác đang tải dở thì tạm nhường rồi tải lại sau; các file còn thiếu của một hội thoại xin Telegram một lần thay vì từng tin.'),
          tr('Telegram: Zago Care nói chuyện với Telegram bằng API layer 232 (như Telegram Desktop 7.3) thay vì layer 198 của thư viện GramJS — tin định dạng phong phú (tiêu đề nhiều cấp, danh sách, ô đánh dấu, trích dẫn, bảng, công thức, hàng nút…) hiện thành chữ đầy đủ, tin dài tự lấy phần còn lại; danh sách việc cần làm hiện tiêu đề + ☐ / ☑; phát trực tiếp có nhãn. Tin cũ đã lưu thành "chưa hỗ trợ" tự lấy lại từ Telegram ở nền sau khi mở app (từng lô nhỏ, không cần mở từng hội thoại), dòng xem trước của hội thoại cũng tự sửa; ảnh trong tin hiện ảnh thật (bấm để xem lớn), video / âm thanh / tệp bấm để tải rồi phát / mở ngay trong tin. Tham gia nhóm bằng link mà nhóm yêu cầu xác minh qua bot thì báo rõ cần tham gia bằng app Telegram.'),
          tr('Telegram, kênh: bài đăng vẽ như Telegram — khung bài rộng cố định, ảnh / video / album sát mép khung; ảnh và video dọc không còn làm khung hẹp lại (hai bên là chính ảnh làm mờ, chữ có chỗ rộng); cảm xúc nằm trong khung bài, bấm để thả / gỡ; chân bài có người đăng · 👁 lượt xem · đã sửa · giờ; thanh bình luận có ảnh người bình luận gần đây. Lượt xem / số bình luận làm mới khi mở kênh và mỗi phút (trước đây là số lúc bài về nên lệch xa Telegram), số lớn viết gọn như Telegram (12.3K).'),
          tr('Telegram: tin chuyển tiếp như Telegram. Ảnh, album, file chuyển tiếp nằm chung một khung với dòng "Chuyển tiếp từ …" (tên dài tự xuống dòng theo bề rộng ảnh, không còn kéo lệch tin); có ảnh đại diện của nguồn (chưa có ảnh thì ảnh chữ); trên tin mình gửi (bong bóng xanh), chữ "Chuyển tiếp từ" và @nhắc tên xanh sáng hơn cho dễ đọc; tin nhận giữ màu xanh cũ.'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa trạng thái đã trả lời / chưa trả lời đánh dấu sai: nay tính theo tin thật mới nhất của hội thoại (bỏ thông báo hệ thống, bản tin OA, tin mẫu), không mất khi mở lại app, tin cũ tải bù không đổi trạng thái; bộ lọc "Chưa trả lời" cũ thực chất chỉ là "Chưa đọc".'),
          tr('Sửa máy nhân viên: lọc danh sách hội thoại (Chưa đọc, Khác, theo kênh, tìm kiếm, Chưa trả lời, theo khoảng ngày) luôn ra danh sách trống — nay lọc trên dữ liệu của máy Boss; mất kết nối Boss thì giữ danh sách đang hiện.'),
          tr('Sửa bộ lọc danh sách hội thoại: bấm tab "Tất cả" nay bỏ mọi bộ lọc (Khác (lưu trữ), Chưa trả lời, khoảng ngày, kênh, đang xem hội thoại ẩn) và chỉ sáng khi không lọc gì — trước đây lọc khoảng ngày / kênh vẫn giữ nên bấm "Tất cả" như không có tác dụng; lọc theo kênh có nhãn ✕ như các bộ lọc khác; "Khác (lưu trữ)" lên đầu menu ⋮, bấm lại để về danh sách chính, số hội thoại trong menu đếm đủ (trước đây chỉ đếm phần đã tải nên lệch với số khi mở thư mục); bỏ lọc không còn làm danh sách nháy trống.'),
          tr('Sửa chat Facebook mã hoá đầu cuối hiện "Lỗi - Thử lại" ở đầu khung chat mỗi lần mở — app không nhận ra hội thoại mã hoá nên cố tải tin cũ qua đường Facebook không hỗ trợ.'),
          tr('Sửa Cài đặt → Tài khoản ghi "Zalo" cho tài khoản Telegram và Telegram Bot — nay hiện đúng tên kênh; xoá tài khoản Telegram Bot dừng bot ngay (trước đây bot vẫn nhận tin tới lần mở app sau).'),
          tr('Sửa tài khoản Zalo Business mất nhãn "Business" sau khi đăng nhập lại bằng QR (cờ bị ghi 0 trước khi đọc gói Business) — nay giữ nguyên, tự đọc lại khi mở app / kết nối lại (tối đa 6 giờ một lần) và cập nhật ngay cả trên máy nhân viên; số điện thoại của tài khoản không còn bị xoá khi Zalo trả thiếu.'),
          tr('Sửa tìm @username Telegram gọi Telegram ở mỗi phím gõ (dễ bị Telegram giới hạn) và đôi khi hiện nhầm người của từ khoá trước — nay chờ ngừng gõ rồi mới tìm, kết quả cũ về muộn bị bỏ qua.'),
          tr('Sửa Nhật ký liên tục báo "Blocked zalo:getUserInfo … is not an active Zalo connection" khi nhóm Telegram có tin mới — app gọi nhầm hàm lấy thông tin người gửi của Zalo cho tài khoản Telegram (mỗi người gửi chưa rõ tên một lần / phút).'),
          tr('Sửa đang chat mà điện thoại và khách vẫn thấy chưa đọc: tin mới vào hội thoại đang mở nay được báo đã đọc lên Telegram và Facebook (trước đây chỉ khi bấm vào hội thoại — Telegram còn trả số chưa đọc về app); Zalo "đã xem" lấy đúng tin khách gửi mới nhất (trước đây có lúc lấy tin của mình / tin hệ thống nên Zalo không nhận). Chỉ báo khi hội thoại đang hiện, cửa sổ đang mở và bạn có thao tác chuột / phím trong 1 phút — bỏ máy đi thì báo khi bạn quay lại; loạt tin liên tiếp gom thành một lần báo.'),
          tr('Sửa tin mới của hội thoại vừa xem bị tính đã đọc (không chuông, không số chưa đọc, Zalo vẫn báo "đã xem") khi bạn đang ở trang khác (Tổng quan, CRM, Cài đặt…) — nay vẫn là chưa đọc và có thông báo như các hội thoại khác.'),
          tr('Chuyển hội thoại bằng phím Tab, mở từ Chat nhanh hoặc từ nhắc hẹn nay cũng báo đã đọc lên Zalo / Facebook / Telegram như khi bấm trong danh sách (trước đây chỉ trên máy, hoặc chỉ Zalo).'),
          tr('Sửa thứ tự tin khi chat nhanh trên Telegram: máy tính chạy nhanh vài giây so với giờ chuẩn thì tin bạn vừa gửi bị xếp SAU câu khách trả lời ngay và lệch phút so với Telegram Desktop — tin gửi đi (cả Telegram Bot) nay lấy giờ server Telegram, cùng giây thì xếp theo thứ tự trên Telegram; tin đã gửi trong 30 ngày qua tự xếp lại một lần sau khi mở app. Cài đặt → Nhật ký báo "[Đồng hồ]" khi đồng hồ máy lệch từ 2 giây.'),
          tr('Sửa vào hội thoại Telegram lúc vừa mở app (hoặc mạng vừa có lại) thì ảnh, video để trống tới khi mở lại hội thoại — yêu cầu tải lúc Telegram đang kết nối nay chờ kết nối xong rồi tải (tối đa 45 giây) thay vì bỏ luôn.'),
          tr('Sửa đồng bộ tin nhắn từ điện thoại Zalo làm tin đã gửi bị nhân đôi: điện thoại không lưu mã tin thật cho tin gửi từ máy khác (Zago Care, Zalo PC) nên bản đồng bộ được thêm thành bản thứ hai — nay nhận ra cùng một tin theo người gửi + mã tin phía máy gửi và không thêm nữa.'),
          tr('Sửa tin nhóm Zalo thỉnh thoảng hiện hai lần: Zalo giao cùng một tin hai lần với mã khác nhau — nay bỏ bản thứ hai (không lưu, không thông báo, không chạy workflow).'),
          tr('Sửa kéo ảnh từ trang web / app khác vào khung chat không có gì xảy ra (trước đây chỉ nhận file kéo từ File Explorer) — nay tải ảnh về rồi đưa vào khay chờ gửi; thả ra ngoài khung chat không còn làm cửa sổ app mở luôn file; kéo vào ô soạn tin hay vùng tin nhắn gửi cùng một cách. App chạy bằng "Run as administrator" (Windows chặn kéo-thả từ File Explorer) thì được nhắc mở lại bình thường.'),
          tr('Sửa Public API danh sách bạn bè Zalo (GET /accounts/:accountId/friends) với tham số search luôn trả rỗng — nay tìm theo tên (không dấu, không phân biệt hoa thường: "dao" ra "Đào") hoặc số điện thoại.'),
          tr('Sửa bình luận bài đăng kênh Telegram sai nhiều chỗ: bình luận bị lưu lẫn vào kênh như bài đăng (thẻ "BÀI ĐĂNG KÊNH", xếp ngược, người gửi hiện "U"), thiếu bình luận vì trùng số với bài của kênh và ghi đè thông tin trả lời của các bài kênh trùng số — bình luận nay nằm ở nhóm thảo luận của kênh; bài kênh bị ghi đè tự sửa lại ở nền sau khi mở app.'),
          tr('Sửa số bình luận của bài album trong kênh Telegram không khớp (đọc ở ảnh đầu album trong khi Telegram gắn số bình luận vào một ảnh khác).'),
          tr('Sửa quay lại từ phần bình luận làm kênh cuộn xuống cuối — nay giữ nguyên vị trí bài đang xem.'),
          tr('Sửa bình luận của bài đăng kênh Telegram hiện thừa ngay trong danh sách bài (giữa các bài, người gửi "U", trích dẫn "[Tin nhắn]") — bản cũ lưu bình luận vào hội thoại của kênh; nay tự chuyển về nhóm thảo luận ở nền sau khi mở app (chỉ bỏ bản trong kênh khi nhóm thảo luận đã có bản đúng; bài thật trùng số bị ghi đè cũng được lấy lại từ Telegram).'),
          tr('Sửa ảnh / video / tệp gửi vào chủ đề của nhóm forum Telegram (chọn từ thư viện hoặc từ máy) rơi ra dòng chính của nhóm thay vì vào chủ đề; trả lời một tin trong chủ đề (cả ảnh, tệp, video) giữ đúng chủ đề và hiện trích dẫn tin được trả lời ngay.'),
          tr('Sửa @nhắc tên trong tin Telegram chỉ là chữ: người được nhắc (nhất là người không có @username) không được Telegram báo — nay gửi kèm liên kết tới người như app Telegram, ở chat thường, chủ đề forum và bình luận bài đăng (tin có ký hiệu định dạng ** __ ~~ ` vẫn gửi như cũ); Telegram từ chối nhắc tên thì tin vẫn được gửi, chỉ không kèm liên kết.'),
          tr('Sửa ghi âm trong hội thoại Telegram luôn báo lỗi (gửi nhầm qua đường của Zalo) — nay gửi thành tin thoại Telegram thật, có thời lượng, nghe được trên app Telegram.'),
          tr('Sửa menu ⋮ của danh sách hội thoại bị phần bình luận bài đăng che mất; nút + Thêm tài khoản bị bóp dẹt khi có nhiều tài khoản phải cuộn.'),
          tr('Sửa mỗi tin nhắn Facebook phát âm thanh hai lần cùng lúc và hiện 2 popup thông báo liên tiếp (hai chỗ cùng báo cho một tin); nay báo một lần, kể cả khi app ở nền mà hội thoại đó đang mở.'),
          tr('Sửa lịch trong Quản lý công việc không bao giờ nhắc: tới giờ nhắc app không hiện gì (chỉ trang Quản lý công việc nghe và cũng không hiện); nay nhắc ở mọi trang, chỉ nhắc lịch của mình (người tạo hoặc được mời).'),
          tr('Sửa danh sách thông báo ở chuông hiện số "0" thừa trước mỗi thông báo đã đọc / chưa đọc.'),
          tr('Sửa cài đặt thông báo riêng của từng tài khoản (Cài đặt → Thông báo → Áp dụng cho tài khoản) mất sau khi mở lại app; chỉnh âm lượng của một tài khoản không còn tự bật lại âm thanh khi mặc định đang tắt. Cài đặt lưu trên từng máy (máy nhân viên chỉnh riêng), chỉ giữ phần khác mặc định nên đổi mặc định vẫn áp cho phần còn lại; tài khoản có cài đặt riêng ghi "(cài đặt riêng)", bấm "Dùng cài đặt mặc định" để bỏ.'),
          tr('Sửa nút "Nhắn tin" trong hồ sơ người dùng (Telegram, Zalo, Facebook, cả trong bình luận kênh): trước đây người chưa có trong danh sách hiện mã số thay vì tên và ảnh, tin cũ không tải về, mở từ CRM có lúc lại về hội thoại cũ. Nay nút mở popup Nhắn tin nhanh để nhắn ngay mà không rời màn hình đang xem; nút "Mở hội thoại đầy đủ" trong popup mở như bấm trong danh sách. Hồ sơ người Telegram không còn bị lưu thành liên hệ Zalo.'),
          tr('Sửa Nhắn tin nhanh (Ctrl+Shift+N) chỉ gửi được bằng tài khoản Zalo: chọn tài khoản Telegram / Facebook thì chữ, 👍, ảnh, tệp, tin nhắn nhanh đều lỗi im lặng. Nay gửi được mọi kênh (tin đang gửi, gửi lỗi, gửi lại như khung chat), tin trả lời hiện ngay trong popup và không kêu chuông, ô "Đến:" tìm cả liên hệ chưa có trong danh sách và @username Telegram. Ctrl+Shift+N không còn mở thêm ô ghi chú (Ctrl+N).'),
          tr('Sửa Zalo mất kết nối khi mở hoặc đăng xuất Zalo PC: nay tự nối lại ngay trên cùng phiên như Zalo Web, thay vì chờ rồi đăng nhập lại cả phiên (tối đa 5 lần rồi bỏ); lần ngắt ngắn không còn hiện "bị ngắt kết nối". Bấm "Ngắt kết nối" một tài khoản Zalo nay giữ nguyên (trước đây tự đăng nhập lại sau 5 giây).'),
        ],
      },
    ],
  },
  {
    version: '26.10.2',
    date: '10/2026',
    type: 'minor',
    highlights: [
      tr('✅ Trạng thái tin nhắn như Telegram — tin bạn gửi có dấu ✓ đã gửi, ✓✓ đã nhận, ✓✓ xanh đã xem ngay cạnh giờ (Zalo, Facebook, Telegram); rê chuột vào giờ để xem đủ ngày giờ.'),
      tr('🎨 Khung chat kiểu Telegram cho mọi kênh — tên người gửi có màu riêng nằm trong bong bóng ở mọi loại tin, trích dẫn tô màu theo người, giờ nằm cuối dòng chữ; nhóm Telegram hiện chức vụ ở góc phải tên.'),
      tr('🔤 Ảnh đại diện chữ thống nhất — 2 ký tự viết tắt, màu theo người / nhóm, giống nhau từ danh sách hội thoại, khung chat đến CRM và các popup.'),
      tr('🚀 Mở lại app mượt hơn — Telegram đợi giao diện tải xong và app rảnh mới đồng bộ bù tin cũ, hết giật lúc khởi động.'),
      tr('🔗 Link dễ đọc hơn ở giao diện Tối, email bấm được để mở ứng dụng thư; kết quả tìm SĐT Zalo có nút X để ẩn.'),
      tr('🏷️ Gõ @ để nhắc tên như Telegram — danh sách thành viên hiện ngay kèm @username, cuộn xem đủ người; nhóm Telegram lớn tự tìm thêm trên Telegram.'),
      tr('⏬ Video đang tải hiện tiến độ "2.1 / 5.0 MB" như Telegram — tải xong mới phát, không còn mở trình phát bị lỗi.'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Dấu trạng thái cạnh giờ của tin bạn gửi, trên mọi loại tin (chữ, ảnh / video, file, thẻ): đồng hồ = đang gửi, ! đỏ = gửi lỗi, ✓ = đã gửi, ✓✓ = đã nhận, ✓✓ màu nhấn = đã xem. Zalo và Facebook (cả tin mã hoá đầu cuối) đủ 3 mức; Telegram cá nhân có đã gửi / đã xem (Telegram không có mức "đã nhận") và nhận cả khi người kia đọc lúc app đang tắt; Telegram Bot không có báo nên không hiện dấu. Trong nhóm, một người xem là tính đã xem (như Telegram). Người kia nhắn sau tin của bạn thì các tin trước đó cũng tính là đã xem (Zalo không phải lúc nào cũng báo "đã xem").'),
          tr('Rê chuột vào giờ tin nhắn để xem đầy đủ thứ, ngày, giờ.'),
          tr('Nhóm Telegram: chức vụ người gửi (chức vụ tự đặt, Quản trị viên, Chủ nhóm) ở góc phải dòng tên; danh sách quản trị viên được lưu, tự làm mới sau 6 giờ.'),
          tr('Email trong tin nhắn thành link — bấm để mở ứng dụng thư (mailto:), như Telegram.'),
          tr('Nút X ẩn kết quả tìm số điện thoại Zalo ở ô tìm kiếm hội thoại (khi đang tìm, không tìm thấy, đã tìm thấy hoặc đang chờ chọn tài khoản).'),
          tr('Video đang tải về máy hiện tiến độ như Telegram (Telegram, Zalo, Facebook): vòng tiến độ ở giữa + "2.1 / 5.0 MB" ở góc, đang chờ lượt tải thì vòng xoay; tải xong mới phát được — bấm trong lúc tải không mở trình phát (trước đây video Zalo vừa nhận phát thẳng từ máy chủ Zalo, hay lỗi).'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Khung chat kiểu Telegram cho mọi kênh (Zalo, Facebook, Telegram): tên người gửi trong nhóm nằm trong bong bóng ở mọi loại tin — cả ảnh, album, file, thẻ — mỗi người một màu cố định (7 màu, chỉnh riêng cho giao diện Sáng / Tối); khối trích dẫn tô màu theo người được trích.'),
          tr('Giờ gửi nằm cuối dòng chữ cuối khi còn chỗ (tin chữ, chú thích ảnh / file, tin Telegram chỉ có link) — bong bóng gọn hơn.'),
          tr('Ảnh đại diện chữ (2 ký tự viết tắt, màu theo người / nhóm) dùng chung ở danh sách hội thoại, khung chat, thông tin hội thoại, thành viên nhóm, CRM, tìm kiếm, chuyển tiếp, lời mời kết bạn, hồ sơ, tin đánh dấu và ô chọn liên hệ của workflow.'),
          tr('Mở lại app mượt hơn: Telegram chờ danh sách hội thoại hiện xong và app rảnh mới đồng bộ bù, tải lại tin cũ, kiểm tra kênh (chậm nhất 60 giây sau khi mở); tin mới vẫn về và hiện ngay.'),
          tr('Link trong tin ở giao diện Tối đổi sang xanh nhạt, không gạch chân (rê chuột mới gạch) — dễ đọc trên bong bóng xanh; giao diện Sáng giữ nguyên.'),
          tr('Tìm số điện thoại Zalo: ô tìm hội thoại và Tìm kiếm chung dùng chung một lần tìm (không hỏi Zalo 2 lần cho cùng số); kết quả về muộn không hiện lại sau khi đã ẩn hoặc gõ tiếp.'),
          tr('Gõ @ trong nhóm (mọi kênh): danh sách thành viên đọc ngay từ dữ liệu đã lưu, có @username, tìm không dấu theo tên / @username, cuộn hoặc ↓ để xem hết thành viên (trước chỉ hiện 50 người). Telegram: lần đầu lấy thành viên gần đây của nhóm, gõ tên trong nhóm lớn thì tìm thêm trên Telegram — kết quả lưu lại, lần sau không phải tải.'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa Zalo không bao giờ nhận được báo "đã xem" (app nghe sai tên sự kiện của thư viện Zalo) — nay hiện ✓✓ đã xem và dòng "Đã xem" kèm ảnh người xem.'),
          tr('Sửa Facebook bỏ qua báo đã nhận / đã xem từ người nhận (cả tin thường và tin mã hoá đầu cuối).'),
          tr('Sửa tin Telegram tự đổi mã cảm xúc chữ (vd ":))") thành biểu tượng kiểu Zalo — nay giữ nguyên như người gửi gõ.'),
          tr('Sửa gõ @ trong nhóm Telegram lần nào cũng "Đang tải @username..." rất lâu (tải lại từng người, không lưu) và nhóm đông không hiện hết người để nhắc tên.'),
        ],
      },
    ],
  },
  {
    version: '26.10.1',
    date: '10/2026',
    type: 'major',
    highlights: [
      tr('📱 Đồng bộ tin nhắn cũ Zalo từ điện thoại — kéo lịch sử chat trên điện thoại về app theo khoảng thời gian (1 tuần / chọn ngày / toàn bộ), ghép đúng vào hội thoại sẵn có.'),
      tr('💬 Facebook nâng cấp bridge fbchat-v2 2.3.3 — Messenger ổn định hơn; đồng bộ tin nhắn theo khoảng thời gian với nhịp tải như người thật, cuộn lên tải tin cũ, tin mẫu của Page hiện đủ thẻ + nút.'),
      tr('🧩 Ứng dụng tự phát triển — cài và tự viết ứng dụng chạy ngay trong Zago Care (trang riêng, panel chat, nút ô soạn tin, node workflow) tại Công cụ → Ứng dụng, API & Webhook; kèm SDK + CLI.'),
      tr('🔌 Public API v1 gần 300 thao tác + tài liệu đầy đủ — API key theo quyền / tài khoản, sự kiện realtime và webhook gửi ra để kết nối phần mềm khác.'),
      tr('☁️ Internet & Đám mây — địa chỉ Internet cố định qua Cloudflare của bạn; lưu media, sao lưu + đồng bộ DB (mã hoá trên máy) lên Cloudflare R2 hoặc Google Drive (Google One); xem mức dùng và phí ước tính; khôi phục sang máy mới hoặc máy dự phòng.'),
      tr('👥 Boss – nhân viên ổn định và an toàn hơn — tự phục hồi kết nối, đồng bộ realtime 2 chiều đầy đủ, nhân viên dùng được Facebook / Telegram qua máy Boss, siết quyền truy cập tài khoản và file.'),
      tr('📣 CRM Chiến dịch làm lại — xem trước nội dung như khung chat, thống kê realtime, tuỳ chọn gửi ảnh trước / chữ trước hoặc gộp ảnh + chữ thành 1 tin.'),
      tr('🎨 Giao diện mới — bảng màu và bộ thành phần thống nhất cho theme Sáng / Tối, thanh điều hướng gọn với nhóm "Công cụ"; bong bóng chat, Cài đặt, CRM, Workflow làm lại.'),
      tr('💬 Chat nhiều nâng cấp — Tin đánh dấu, My Documents, Thao tác nhanh, thả cảm xúc dạng dọc, mốc ngày + nhãn ngày khi cuộn, tự động đánh dấu đã đọc, chuyển tiếp đúng mọi loại tin Zalo.'),
      tr('✈️ Telegram đầy đủ hơn — Nhóm / Kênh mới, Danh bạ, Cuộc gọi, quản lý nhóm / kênh, bảng Sticker · GIF đồng bộ tài khoản, cảm xúc đủ bộ và đồng bộ 2 chiều, video trong link xem ngay.'),
      tr('⚙️ Workflow — sơ đồ + panel mới, bộ lọc trigger mới, sắp xếp tự động, AI copilot dạng chat và chế độ Mô phỏng không gửi tin thật.'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Đồng bộ tin nhắn từ điện thoại (Zalo): nút trên thanh trên cùng, chọn tài khoản (cả khi Gộp trang) và khoảng thời gian, chạy nền có tiến độ; hội thoại chỉ có trên điện thoại được tạo kèm tên / ảnh; hiển thị bản tin OA và media đã hết hạn.'),
          tr('Facebook: popup "Đồng bộ tin nhắn Facebook" theo tài khoản + khoảng thời gian, không giới hạn số tin, chạy nền và huỷ được; cuộn lên tải tin cũ qua bridge.'),
          tr('Facebook: tin mẫu của Page hiện thành thẻ (ảnh, tiêu đề, carousel) với nút bấm được — mở link, sao chép số điện thoại, gửi lựa chọn cho Trang.'),
          tr('Ứng dụng (plugin): cài từ file zip hoặc thư mục kèm bước duyệt quyền; chạy dạng web, tiến trình riêng hoặc máy chủ ngoài; gắn được trang riêng, panel trong khung chat, nút ở ô soạn tin, cài đặt, node workflow và lịch chạy. Có SDK `@deplao/plugin-sdk`, lệnh `deplao-plugin`, ứng dụng mẫu và ngăn "Phát triển ứng dụng".'),
          tr('Public API v1 (cổng 9900, mặc định tắt): ~293 thao tác cho tài khoản, chat Zalo / Facebook / Telegram, nhóm, nhãn, danh bạ, CRM, workflow, tích hợp, ERP, AI, báo cáo, media, nhân viên; API key theo quyền / tài khoản / IP / hạn dùng; nhật ký request; trang tài liệu + hướng dẫn tích hợp.'),
          tr('Sự kiện realtime (Socket.IO, SSE, polling) và webhook gửi ra có chữ ký HMAC, tự thử lại; trang Webhook gom "Nhận dữ liệu vào" và "Gửi sự kiện ra ngoài".'),
          tr('Cài đặt → Internet & Đám mây: kết nối tài khoản Cloudflare; một chỗ duy nhất cấu hình địa chỉ Internet (Địa chỉ tạm / Cloudflare tự động / ngrok / Cloudflare thủ công) cho nhân viên ở xa, webhook và thanh toán.'),
          tr('Lưu media lên Cloudflare R2 hoặc Google Drive: tải lên chạy nền, tự lấy lại khi file trên máy thiếu, tuỳ chọn giải phóng ổ máy, phạm vi theo tài khoản và ngày, công cụ dọn file trên kho (quét trước, xác nhận mới xoá).'),
          tr('Sao lưu & đồng bộ DB lên R2 hoặc Google Drive: mã hoá trên máy bằng mật khẩu sao lưu, chế độ Theo giờ / Realtime; khôi phục từng bước sang máy mới, máy dự phòng tự theo dõi bản sao; tự tạm dừng chiến dịch / workflow sau khôi phục để không gửi trùng.'),
          tr('Chọn kho lưu Cloudflare R2 hoặc Google Drive (Google One): đăng nhập Google trên trình duyệt, Zago Care chỉ được quyền với file do chính nó tạo (thư mục "Zago Care" trong Drive); dùng client Google chung của Zago Care hoặc client OAuth riêng; đổi kho khi đồng bộ đang tắt, bản trên kho cũ vẫn giữ.'),
          tr('Mức sử dụng & chi phí: % phần miễn phí và ngưỡng tính phí — R2: dung lượng (GB-tháng), Ghi (Class A), Đọc (Class B), tải xuống; Google Drive: dung lượng tài khoản, đơn vị Drive API, tải lên / tải xuống trong ngày — kèm phí ước tính tháng này + dự kiến cả tháng (USD, quy đổi ₫) và giải thích từng mục; số toàn tài khoản R2 khi token có quyền "Account Analytics: Read".'),
          tr('Chat: Tin đánh dấu cho mọi kênh, Lưu vào My Documents (Zalo, luôn ghim đầu danh sách), Copy hình ảnh, xem bộ sưu tập ảnh từ cũ đến mới.'),
          tr('Thao tác nhanh "+" cạnh ô tìm kiếm hội thoại: tạo nhóm Zalo / Telegram / Messenger, tham gia nhóm bằng link (có xem trước), thêm bạn, thêm lịch hẹn và ghi chú nhanh.'),
          tr('Tự động đánh dấu đã đọc theo khoảng thời gian (menu ⋮ → Tự động), đồng bộ lên Zalo, Telegram, Facebook.'),
          tr('Telegram: Nhóm mới, Kênh mới (công khai / riêng tư), Danh bạ, nhật ký cuộc gọi + báo cuộc gọi đến; màn Quản lý nhóm / kênh (mô tả, link mời, nhóm thảo luận, tự xoá tin…).'),
          tr('Telegram: bảng Sticker · GIF đồng bộ với tài khoản (bộ đã thêm, gần đây, yêu thích, GIF đã lưu), tìm bộ sticker / GIF; bấm sticker trong chat để xem và thêm cả bộ.'),
          tr('Telegram: lưới đầy đủ cảm xúc của Telegram khi chuột phải, dòng "Đã xem" (ai đã xem trong nhóm), thẻ "Chuyển tiếp từ…", trích dẫn hiện tên người gửi.'),
          tr('Telegram: link có video (TikTok…) phát ngay trong thẻ — tự phát không tiếng, bật tiếng tại chỗ; thẻ link hiện tên trang, tiêu đề, mô tả.'),
          tr('Mốc ngày trong khung chat ("Hôm nay", "Hôm qua", "5 ngày trước, 12-10"…) và nhãn ngày nổi khi cuộn.'),
          tr('Workflow: AI copilot dạng chat để thiết kế / sửa kịch bản; chế độ Mô phỏng chạy thử không gửi tin thật; nút "Sắp xếp tự động" cho sơ đồ; bộ lọc trigger mới (vai trò người gửi trong nhóm, loại trừ người gửi / hội thoại, chỉ khi được @nhắc…).'),
          tr('CRM Chiến dịch: tuỳ chọn "Ảnh kèm chữ" — gửi ảnh trước / chữ trước hoặc gộp thành 1 tin (Telegram gửi album có chú thích).'),
          tr('Tin nhắn nhanh và Nhãn Local áp dụng được cho nhiều tài khoản cùng lúc.'),
          tr('Đăng nhập lại Facebook ngay từ Dashboard khi hết phiên (giữ nguyên dữ liệu chat); form đăng nhập có nút hiện mật khẩu, Enter để đăng nhập.'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Bridge Facebook lên fbchat-v2 2.3.3 (mautrix-meta 8/2026): hết lỗi socket Messenger kẹt ở bước đồng bộ ban đầu; E2EE dùng thư viện mới; đăng nhập chạy bằng bridge riêng tương thích trang đăng nhập hiện tại của Facebook.'),
          tr('Facebook tải lịch sử theo nhịp người thật (nghỉ ngẫu nhiên, ≤ 10 trang/phút, ≤ 240 trang/giờ), tự dừng 30 phút khi có dấu hiệu checkpoint; popup nhắc rủi ro trước mỗi lượt.'),
          tr('Kết nối nhân viên: trạng thái hiển thị đúng, tự kết nối lại và tự chuyển khi địa chỉ Boss đổi, nhận bù sự kiện bị lỡ; mất kết nối thì giữ dữ liệu đang có thay vì trắng trang.'),
          tr('Nhân viên dùng được thao tác Facebook / Telegram (chạy trên máy Boss); đồng bộ realtime cả sửa, xoá, cảm xúc; quyền ERP của nhân viên kiểm tra trên Boss.'),
          tr('Giao diện: bảng màu mới cho cả Sáng / Tối, thanh điều hướng còn Dashboard · Chat · CRM · Báo cáo · Công cụ · Cài đặt, bong bóng chat có giờ bên trong; Cài đặt, CRM, Workflow, Tích hợp, ERP theo kiểu mới; bộ thành phần giao diện dùng chung (xem ở Cài đặt → Giao diện).'),
          tr('Workflow: thẻ node và panel cài đặt thiết kế lại (gom nhóm trường, kéo rộng panel), ô chọn liên hệ tìm không dấu + phân trang, "Chèn biến" đúng theo trigger; sửa loạt mẫu trong kho mẫu.'),
          tr('CRM Chiến dịch: danh sách gọn, màn chi tiết hiện nội dung gửi theo từng bước như khung chat (thay chuỗi JSON), thống kê realtime, tìm / lọc liên hệ.'),
          tr('Danh sách hội thoại: cuộn và đổi tài khoản mượt hơn, ảnh nhóm chỉ tải cho hàng đang hiện, giữ vị trí cuộn theo từng thư mục, hội thoại ghim luôn ở đầu.'),
          tr('Khung chat mượt hơn: bớt render lại toàn app khi có tin mới / đang gõ, tải tin cũ sớm hơn và giữ đúng vị trí cuộn.'),
          tr('Chuyển tiếp hỗ trợ đúng mọi loại tin Zalo (chữ định dạng, link, danh thiếp, sticker, tin thoại, video, album, ảnh chưa tải về).'),
          tr('Trả lời (trích dẫn) giữ theo từng hội thoại; đang sửa tin mà đổi hội thoại thì huỷ sửa.'),
          tr('Thả cảm xúc dạng thanh dọc dễ chọn, tự mở lên / xuống theo chỗ trống; Zalo / Facebook giữ 6 cảm xúc quen thuộc.'),
          tr('Panel Thành viên nhóm lấy đủ danh sách như CRM (cả thành viên quét ẩn / thu thập từ Telegram), phân trang và tìm không dấu; chỉ gọi API khi mở lần đầu.'),
          tr('Telegram kênh: bài đăng gửi từ app hiện đúng ngay, tin hệ thống thành dòng thông báo, ảnh nhóm / kênh mới hiện ngay.'),
          tr('Báo cáo chia theo ngày lịch — điểm "hôm nay" có số liệu đúng; khoảng 7 / 30 / 90 ngày tính từ 00:00.'),
          tr('Zalo: ảnh JPEG XL hiển thị được (tự đổi sang JPG), media hết hạn báo rõ kèm "Thử tải lại"; nâng thư viện zca-js 2.2.0.'),
          tr('CRM liên hệ Zalo tự làm mới tên / ảnh cũ hoặc lỗi; tích hợp Sapo đăng nhập đúng bằng API Key + Secret của ứng dụng riêng.'),
          tr('Giới thiệu & Hướng dẫn sử dụng viết lại theo bản mới: đủ Zalo, Facebook, Telegram, Telegram Bot; thêm mục Đồng bộ tin nhắn cũ, Ứng dụng, API & Webhook, Internet & Đám mây; hướng dẫn trong trang Báo cáo, bảng Công cụ và tài liệu API (/docs) theo đúng giao diện và đường dẫn hiện tại.'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa bản cài báo "SyntaxError" và không mở được — bước bỏ console khi build làm hỏng main.js; nay dùng parser và chặn đóng gói nếu có lỗi cú pháp.'),
          tr('Sửa reaction Telegram bị lưu thành "1 đống icon", reaction từ Telegram không về app, reaction Zalo bị đếm gấp đôi.'),
          tr('Sửa xoá / thu hồi tin trong chat riêng Telegram làm bài kênh trùng mã bị đánh dấu "đã thu hồi".'),
          tr('Sửa link YouTube trên Telegram tải nhầm cả video và vỡ ảnh xem trước; chú thích ảnh / file Telegram gửi qua workflow / API bị mất.'),
          tr('Sửa đánh dấu đã đọc Telegram vẫn còn dấu @ / ❤ trên app Telegram; đổi ảnh nhóm và cấp quyền quản trị siêu nhóm Telegram luôn lỗi.'),
          tr('Sửa Facebook tải lịch sử ra 0 tin, tin mẫu của Page bị rỗng; đăng nhập lại Facebook không còn xoá tin cũ.'),
          tr('Sửa ảnh JPEG XL của Zalo không hiện kèm vòng lặp tải lại vô hạn; bấm trích dẫn ảnh trong album báo "Không tìm thấy tin nhắn".'),
          tr('Sửa chuyển tiếp album chỉ gửi 1 ảnh, video chuyển tiếp thành file .mp4.'),
          tr('Sửa nhãn Trưởng nhóm / Phó nhóm Zalo bị đảo ở panel thành viên; avatar nhóm mới kẹt chữ cái.'),
          tr('Sửa hội thoại ghim không hiện ở đầu khi nằm ở trang sau của danh sách.'),
          tr('Sửa "Tạo bình chọn" trong khung chat luôn báo lỗi ở mọi kênh.'),
          tr('Sửa workflow Telegram (tài khoản cá nhân) gửi tin rỗng khi nội dung lấy từ node AI.'),
        ],
      },
      {
        category: 'security',
        items: [
          tr('Chặn trang web / iframe trong app đọc file bất kỳ trên máy qua `local-media://`; giới hạn kích thước request relay trước khi xác thực.'),
          tr('Nhân viên chỉ đọc / ghi được tài khoản được giao; không còn đọc được khoá ký token và token tunnel qua API cài đặt.'),
          tr('File trên Boss cần phiên nhân viên hợp lệ; thu hồi token khi khoá / xoá / đổi mật khẩu nhân viên, thêm "Đăng xuất tất cả nhân viên".'),
          tr('Proxy nhân viên chỉ gọi được các thao tác cho phép, không gửi được file ngoài thư mục media; chặn tải URL vào mạng nội bộ (SSRF).'),
        ],
      },
      {
        category: 'removed',
        items: [
          tr('Gỡ "Tải tin nhắn cũ" của Zalo — thay bằng Đồng bộ tin nhắn từ điện thoại.'),
          tr('Cài đặt bỏ tab API và Webhooks (chuyển sang Công cụ → Ứng dụng, API & Webhook); cấu hình địa chỉ / tunnel chuyển về Cài đặt → Internet & Đám mây.'),
          tr('Dashboard bỏ "Cập nhật cookie" Facebook — hết phiên thì đăng nhập lại.'),
          tr('Gỡ màn đăng nhập nhân viên cũ không còn dùng.'),
        ],
      },
    ],
  },
  {
    version: '26.10.0',
    date: '10/2026',
    type: 'major',
    highlights: [
      tr('🚀 Khởi động nhanh và ổn định hơn — tách tiến trình khởi động, chỉ phục hồi kênh sau khi giao diện đã sẵn sàng; sửa màn hình trắng và lỗi crash khi mở app trên Windows.'),
      tr('🧩 Trung tâm "Tất cả tính năng" — một panel tìm kiếm giúp mở nhanh mọi trang và tab con, kèm bật/tắt từng mục hiển thị trên thanh bên.'),
      tr('💬 Facebook cá nhân ổn định hơn — giữ phiên chat riêng tư E2EE qua lần khởi động lại, tự kết nối lại khi mất mạng, đồng bộ lịch sử và hiển thị đúng tên/avatar của từng người.'),
      tr('🤖 AI đa nhà cung cấp — bổ sung GPT-6, Claude 5.5, Fable 5.1 và DeepSeek V4 mới nhất; AI Assistant và Workflow dùng chung một lớp adapter.'),
      tr('✈️ Telegram User và Bot tin cậy hơn — phục hồi channel lưu trữ, poll, mention và trạng thái đồng bộ phản ánh đúng thực tế.'),
      tr('💬 Chat trực quan hơn — bubble Poll Telegram, mention bấm được, tin nhắn thu hồi chứa ảnh/file hiển thị lại đúng nội dung gốc.'),
      tr('⚡ Mở trang và xem báo cáo nhanh hơn — tải trang theo nhu cầu, thêm chỉ mục database, Analytics chỉ nạp dữ liệu của tab đang xem.'),
      tr('🔧 Sửa Zalo reaction không thả được; node thông báo tự lấy nội dung từ node phía trước thay vì gửi tin rỗng.'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Trung tâm "Tất cả tính năng" — panel trượt kèm ô tìm kiếm, gom hàng chục điểm đến theo nhóm Truy cập chính, CRM, Workflow, Tích hợp, Báo cáo, Quản lý công việc và Cài đặt; mở thẳng đúng tab/sub-view con.'),
          tr('Bật/tắt hiển thị từng mục trên thanh bên — lựa chọn được lưu cho lần sau; Dashboard và Chat luôn hiển thị cố định.'),
          tr('Nút mở Trung tâm tính năng đặt trên thanh trên cùng.'),
          tr('Tiến trình khởi động tách riêng chặn native addon WebSocket tuỳ chọn — loại bỏ lỗi crash khi mở app trên Windows.'),
          tr('Renderer báo sẵn sàng — Facebook, Telegram, Zalo và migration chỉ bắt đầu chạy sau khi giao diện đã vẽ xong khung hình đầu tiên.'),
          tr('Facebook nhận diện lại tên và avatar liên hệ — tra cứu theo đúng mã người dùng, không còn lấy nhầm hồ sơ đang đăng nhập.'),
          tr('Đồng bộ lịch sử Facebook qua bridge — lấy cả hội thoại chat riêng tư E2EE mà bản đồng bộ web bỏ sót; hội thoại và tin cũ được tự động sửa lỗi người gửi.'),
          tr('Bổ sung loạt thao tác Facebook: bình chọn poll, ghim/bỏ ghim tin, đánh dấu đã xem, đổi giao diện hội thoại, tạo ghi chú, thêm/xoá quản trị viên nhóm, duyệt thành viên chờ và lấy/đặt link mời nhóm.'),
          tr('Zalo lưu mention của nhóm thành dữ liệu riêng — giữ đúng vị trí và người được nhắc.'),
          tr('Bubble Poll Telegram — hiển thị câu hỏi, lựa chọn kèm %, đáp án đã chọn/đáp án đúng và nhãn chọn nhiều, đố vui, đã đóng.'),
          tr('Node thông báo Telegram để trống nội dung sẽ tự lấy văn bản từ node phía trước trong workflow.'),
          tr('Bổ sung model AI: GPT-6 (Luna/Sol/Astra), GPT-4o, Claude Sonnet 5.5, Opus 5.5, Fable 5.1; hỗ trợ tự nhập "Custom model" cho OpenRouter.'),
          tr('Model mặc định cho node AI nâng lên dòng GPT-5.6.'),
          tr('Bổ sung bộ kiểm thử tự động cho bridge E2EE (kết nối, sự kiện tin nhắn, an toàn media, lưu thiết bị) — phát hiện lỗi sớm khi nâng cấp.'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Facebook gộp luồng kết nối dashboard và tự khởi động; tự thử lại khi kết nối lúc mở app thất bại (giãn dần theo thời gian) và bỏ bước kiểm tra cookie dư thừa — app mở nhanh, không phải bấm "Kết nối" thủ công.'),
          tr('Facebook giữ nguyên phiên chat riêng tư E2EE qua lần khởi động lại; thời gian kết nối tăng lên 60 giây và xác minh thật trước khi báo thành công.'),
          tr('Facebook tự kết nối lại theo cơ chế thống nhất với thời gian chờ tăng dần; trạng thái E2EE lấy từ socket mã hoá thật thay vì tín hiệu phụ, tránh báo "đã kết nối" giả.'),
          tr('Facebook phân biệt lỗi mạng tạm thời với cookie hết hạn — lỗi kết nối/máy chủ không còn làm ngắt listener vĩnh viễn.'),
          tr('Facebook kiểm tra kết quả thật của mọi thao tác nhóm (đổi tên, emoji, nickname, quyền admin, duyệt thành viên, link mời) — không còn báo thành công giả.'),
          tr('Facebook chặn thao tác nhóm trên hội thoại chat riêng 1:1 với thông báo tiếng Việt rõ ràng thay vì lỗi mơ hồ từ Facebook.'),
          tr('Facebook tự làm mới avatar hội thoại bị sai sau khi tải hộp thư; số chưa đọc lấy đúng từ dữ liệu Facebook và không bị xoá khi tải lại.'),
          tr('Tin nhắn lịch sử Facebook đánh dấu là đã đồng bộ, không phát lại như tin mới — tránh chạy trùng workflow sau khi mở lại app.'),
          tr('Telegram User: channel mới luôn được tạo tác vụ phục hồi, quét hết cả thư mục lưu trữ ("Khác"); kiểm tra kết nối và tự kết nối lại có thời gian chờ rõ ràng.'),
          tr('Telegram User: đối soát thành viên không còn suy nhầm khi danh sách hội thoại bị cắt bớt; nhập lịch sử dài không làm đơ giao diện; thu hồi tin giữ lại đúng loại nội dung và nội dung gốc.'),
          tr('Telegram User: trạng thái đồng bộ phản ánh đúng thực tế (không báo "hoàn tất" khi còn lỗi), hàng đợi phục hồi channel tự giải phóng khi tiến trình treo.'),
          tr('Telegram Bot: hỗ trợ poll đầy đủ (kể cả thêm lựa chọn, cập nhật phiếu), mention theo vị trí và xác minh kết quả gửi/sửa/xoá/ghim/reaction từ Telegram.'),
          tr('AI: gom việc gọi nhà cung cấp vào một adapter chung, tự chuẩn hoá model cũ về model hiện hành và tự cập nhật lại Assistant đã lưu — không cần cấu hình lại thủ công.'),
          tr('AI: điều chỉnh riêng theo từng nhà cung cấp để ổn định (Gemini dùng systemInstruction, Claude 5 bỏ temperature, GPT-6 dùng Responses API, DeepSeek bỏ tham số cũ).'),
          tr('Workflow: node Zalo thả cảm xúc bổ sung trường tin nhắn/hội thoại và hỗ trợ cảm xúc dạng tên (Like, Tim, Haha...) thay cho số.'),
          tr('Workflow: dữ liệu kích hoạt thu thập thêm mã tin nhắn, tên nhóm và tên người gửi — template có sẵn thông tin đầy đủ hơn.'),
          tr('Workflow: tham chiếu dữ liệu node dùng ID ổn định (tránh nhầm khi nhiều node trùng tên); danh sách "dữ liệu node phía trước" thu gọn được.'),
          tr('Analytics: chỉ nạp dữ liệu của tab đang xem; nhãn "Tổng tin nhắn" ghi rõ kỳ thời gian; thống kê thời gian phản hồi và bản đồ nhiệt tính trực tiếp trong database nên mở báo cáo an toàn với kho tin lớn.'),
          tr('Hiệu năng giao diện: các trang lớn tải theo nhu cầu; bỏ tải toàn bộ danh bạ trước khung hình đầu tiên; danh sách hội thoại phân trang.'),
          tr('Database: thêm chỉ mục cho phân trang và báo cáo; các bước làm sạch/migration nặng chỉ chạy một lần thay vì quét toàn bảng mỗi lần mở app.'),
          tr('Database: tổng quan dashboard lọc theo khoảng thời gian và loại hội thoại thay vì đếm toàn bộ dữ liệu.'),
          tr('IPC: giới hạn số tin nhắn trả về mỗi lượt và phân trang danh bạ — tránh làm đơ khi truy vấn khối lượng lớn.'),
          tr('CRM nhóm Telegram: thiết kế lại panel thành viên — tìm kiếm nhóm, làm mới, tìm thành viên, chọn tất cả và nhãn vai trò rõ ràng.'),
          tr('Forum Topics: badge chưa đọc không tự bật lại sau khi đã đọc; làm nổi bật topic đang mở và topic General.'),
          tr('Giao diện Sáng: lưới album và card poll Telegram không còn nền tối trên nền sáng; icon thanh ghim hiển thị đúng màu ở cả hai giao diện.'),
          tr('Hỗ trợ thêm phiên bản bridge E2EE 2.3.2 và bước build nhanh cho môi trường phát triển.'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa màn hình trắng/xanh khi mở app — tiến trình chính chờ giao diện sẵn sàng và có cơ chế khôi phục nếu khung hình đầu tiên không xuất hiện.'),
          tr('Sửa lỗi crash khi mở app trên Windows do native addon WebSocket của thư viện Zalo sau khi nâng cấp Electron.'),
          tr('Sửa tình trạng app "kẹt" E2EE sau khi khởi động lại, trước đây phải bật/tắt thủ công mới chat riêng tư được.'),
          tr('Sửa lỗi avatar Facebook — hội thoại hoặc Page bị gán nhầm avatar của chính tài khoản; tự làm mới avatar nghi vấn sau khi tải hộp thư.'),
          tr('Sửa số chưa đọc Facebook bị tăng gấp đôi mỗi tin đến và tồn sai sau khi đồng bộ.'),
          tr('Sửa nhận diện tin nhắn của chính mình trên Facebook và Telegram — không còn nhầm tin người khác thành đã gửi hoặc bỏ sót thông báo tin đến.'),
          tr('Sửa danh sách hội thoại không hiện lại sau khi khởi động lại (một liên hệ tạm làm bộ đệm bị coi là đầy).'),
          tr('Sửa tin nhắn thu hồi chứa ảnh/file bị mất khung xem trước khi mở lại nội dung gốc.'),
          tr('Sửa Zalo reaction không thả được — gửi đúng tham số thư viện kèm định danh tin nhắn và hội thoại.'),
          tr('Sửa dữ liệu thu hồi của Zalo bị lưu nhầm thành bong bóng tin nhắn thay vì xử lý đúng.'),
          tr('Sửa poll Telegram cập nhật phiếu bầu và trạng thái đóng/mở hiển thị đúng.'),
          tr('Sửa mention của Zalo và Telegram bị mất khi gửi tin; @username cũ bấm vào mở đúng hồ sơ.'),
          tr('Sửa link preview không hiển thị ở một số workflow do sai tên hành động.'),
          tr('Sửa `$trigger.groupName` chưa có ngay trong lần chạy workflow với tin nhắn nhóm Zalo.'),
          tr('Sửa tham chiếu node dễ nhầm khi nhiều node dùng cùng nhãn.'),
          tr('Sửa build bridge dùng cache/safe-directory sai khiến khi chạy dev vẫn dùng binary E2EE cũ.'),
        ],
      },
      {
        category: 'removed',
        items: [
          tr('Gỡ các màn hình quản lý Telegram Bot riêng (project, lệnh, rule, lịch chạy, báo cáo) — toàn bộ năng lực đã chuyển sang node Workflow.'),
          tr('Gỡ các tệp và nhánh code trùng lặp của hệ thống Telegram Bot cũ.'),
          tr('Gỡ biểu đồ "Thời gian phản hồi theo giờ" khỏi tab Tổng quan của Báo cáo (đã có ở tab Tin nhắn).'),
        ],
      },
    ],
  },
  {
    version: '26.9.0',
    date: '09/2026',
    type: 'major',
    highlights: [
      tr('💬 Facebook cá nhân nâng cấp thư viện fbchat-v2 lên bản mới nhất — thay đổi đăng nhập tài khoản có 2FA, chat riêng tư E2EE và trạng thái thiết bị ổn định hơn sau khi mở lại ứng dụng.'),
      tr('✈️ Đồng bộ Telegram User đáng tin cậy hơn — phục hồi tin nhắn của channel, supergroup và topic sau khi mất mạng; tiến trình tiếp tục được sau khi khởi động lại app.'),
      tr('🤖 Workflow Telegram Bot hoàn thiện — thêm đầy đủ trigger, hành động quản trị nhóm, gửi media, reaction, poll và Reply Keyboard hoặc Inline Button trực quan.'),
      tr('🔄 Workflow Chuyển tiếp tin nhắn đa kênh — chọn rõ tài khoản gửi và đích, gửi linh hoạt giữa Zalo, Facebook, Telegram User và Telegram Bot, kể cả ảnh và file.'),
      tr('🗂️ Thư viện ảnh và file dùng chung giữa các trang — lọc theo một trang hoặc tất cả trang, nhớ phạm vi đã chọn và gửi đúng kênh đang sử dụng.'),
      tr('💻 Giao diện tự phục hồi sau khi gập/mở laptop — đồng bộ nền tiếp tục chạy và renderer sẽ kết nối lại an toàn nếu Windows tạm dừng kết nối cục bộ.'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Đăng nhập Facebook cá nhân bằng Messenger Lite — hỗ trợ email hoặc số điện thoại, mật khẩu, mã 2FA TOTP hoặc SMS, captcha và xác nhận thiết bị theo từng bước.'),
          tr('Lưu trạng thái thiết bị Facebook E2EE an toàn — phiên chat riêng tư không phải khởi tạo lại hoàn toàn khi đóng và mở ứng dụng.'),
          tr('Đăng nhập Facebook kiểm tra tương thích bridge trước khi sử dụng — phát hiện sớm phiên bản hoặc khả năng bridge không phù hợp, thay vì lỗi mơ hồ khi chat.'),
          tr('Gửi file Facebook theo một luồng thống nhất — kiểm tra file tồn tại, kích thước tối đa 25 MB và định dạng được hỗ trợ trước khi gửi.'),
          tr('Các thao tác Facebook trong chat riêng tư E2EE — thu hồi, sửa tin, đang nhập và xác nhận đã đọc được gửi lên Messenger thực tế.'),
          tr('Điều chỉnh chiều rộng danh sách hội thoại — kéo divider giữa sidebar và khung chat, phạm vi 240–480 px và tự lưu cho lần sau.'),
          tr('Bộ chọn phạm vi thư viện — chọn một tài khoản cụ thể hoặc Tất cả trang; hiển thị avatar, tên và kênh của từng tài khoản.'),
          tr('Thư viện media gửi đa kênh — ảnh/file đã lưu có thể gửi sang Facebook, Telegram User, Telegram Bot hoặc Zalo theo đúng hội thoại đích.'),
          tr('Telegram Bot có thêm 6 trigger workflow: nhận tin nhắn, nhận lệnh, nhấn Inline Button, bot vào/rời nhóm, tin nhắn bị sửa và yêu cầu vào nhóm.'),
          tr('Telegram Bot có bộ lọc trigger — giới hạn theo chat, nội dung, từ khóa, alias lệnh, tham số và danh sách người được phép.'),
          tr('Telegram Bot gửi tin nhắn với Reply Keyboard hoặc Inline Button — hỗ trợ nhiều hàng nút, callback và nối callback đến node tiếp theo trong cùng workflow.'),
          tr('Telegram Bot có thêm hành động gửi ảnh/video/file, chuyển tiếp, sửa/xóa/ghim tin, reaction, poll, typing, cấm và hạn chế thành viên.'),
          tr('Workflow chọn tài khoản rõ ràng theo từng node — hành động chỉ hiện các tài khoản phù hợp với kênh đang chọn.'),
          tr('Chuyển tiếp workflow đa kênh — gửi văn bản, ảnh và file giữa Zalo, Facebook, Telegram User và Telegram Bot.'),
          tr('Telegram User có queue phục hồi channel lưu trong database — không mất tiến trình nếu ứng dụng bị tắt hoặc khởi động lại giữa lúc đồng bộ.'),
          tr('Telegram User tự sửa access hash thiếu khi có thể, quét thêm hội thoại Archived và phát tiến trình đồng bộ cho giao diện.'),
          tr('Quét thành viên nhóm Zalo dùng hook mới, không còn yêu cầu kiểm tra premium.'),
          tr('Zalo kiểm tra file ảnh trước khi gửi; GIF được gửi theo luồng đính kèm riêng để tương thích thư viện Zalo.'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Facebook tự xác định loại hội thoại từ dữ liệu đã lưu thay vì đoán theo ID số; chat riêng đi E2EE, group đi REST và hội thoại chưa xác định báo lỗi rõ ràng.'),
          tr('Facebook bỏ toàn bộ fallback E2EE sang REST — không còn nguy cơ một tin nhắn riêng tư bị gửi trùng khi bridge timeout hoặc trả lỗi.'),
          tr('Facebook serialize các request bridge, loại bỏ event/response từ process cũ và giới hạn queue/buffer để bridge ổn định khi gửi đồng thời nhiều thao tác.'),
          tr('Facebook phân biệt lỗi mạng tạm thời với cookie hết hạn — lỗi DNS hoặc kết nối không còn làm ngừng reconnect MQTT nhầm.'),
          tr('Facebook giảm log nhạy cảm và log quá dài; bổ sung số liệu nội bộ cho restart bridge, event cũ, lỗi gửi và lỗi lưu state.'),
          tr('Telegram User backfill phân trang, giới hạn nhịp request và tăng số lát channel difference để theo kịp channel/supergroup lớn mà ít FLOOD_WAIT hơn.'),
          tr('Telegram User xử lý FLOOD_WAIT bằng thời điểm retry lưu trong database thay vì đánh fail; lỗi typing/reaction không còn làm hỏng toàn bộ vòng GetDifference.'),
          tr('Telegram User tải media sau khi đã phát event tin nhắn — sticker/ảnh mới có thể hiện ngay, không cần chọn lại hội thoại.'),
          tr('Telegram User cập nhật preview, thời gian last message và avatar channel ngay khi đồng bộ; lỗi CHANNEL_PRIVATE có thông báo dễ hiểu.'),
          tr('Tên người trong Telegram service message lấy từ peer đã đồng bộ, hiển thị đúng người tham gia/rời nhóm thay vì tên rỗng hoặc ghép sai.'),
          tr('Telegram Bot kiểm tra kết quả thực tế của mọi action API: gửi, chuyển tiếp, sửa, xóa, ghim, reaction, poll và typing không còn báo thành công giả.'),
          tr('Telegram Bot phát hiện lỗi 409 khi token bị process khác polling; dừng vòng retry vô tận và báo tài khoản bot cần xử lý.'),
          tr('Node Telegram Bot được gộp vào nhóm Hành động và Kích hoạt chung với các kênh khác; danh sách chỉ hiện action phù hợp với kênh Bot.'),
          tr('Thư viện tải folder và media theo nhiều chủ sở hữu, lưu lại phạm vi người dùng chọn; panel topic forum tận dụng toàn bộ chiều rộng danh sách hội thoại.'),
          tr('Bảo mật state E2EE bắt buộc dùng safeStorage; cơ sở dữ liệu log câu SQL và số lượng tham số khi lỗi nhưng không ghi giá trị nhạy cảm.'),
          tr('Migration dữ liệu giữ cả bản ghi nguồn/đích khi có hội thoại trùng; giảm spam log upsert thành viên lúc Telegram catch-up.'),
          tr('Avatar nhóm composite ưu tiên người có ảnh và fallback về chữ cái khi ảnh lỗi; @mention trong caption video và sticker realtime được render chính xác hơn.'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa tạo mã 2FA Facebook TOTP với otplib mới và kiểm tra định dạng Base32 trước khi đăng nhập.'),
          tr('Sửa Facebook bridge cũ phát event đóng hoặc response muộn làm reconnect nhầm; response E2EE thiếu message ID giờ trả lỗi thay vì gửi lặp qua REST.'),
          tr('Sửa xác nhận đã đọc Facebook dùng watermark thời gian tin mới nhất thực tế; IPC trả đúng kết quả thất bại thay vì luôn thành công.'),
          tr('Sửa chuyển tiếp Facebook xác định loại hội thoại đích, không còn dùng loại group của tin nguồn để quyết định cách gửi.'),
          tr('Sửa reaction Facebook chỉ ghi local sau khi Messenger nhận thành công.'),
          tr('Sửa parse phản hồi GraphQL Facebook gồm anti-JSON prefix và các dạng lỗi khác nhau, tránh coi mutation thất bại là thành công.'),
          tr('Sửa login/lưu file Facebook: từ chối file thiếu, rỗng, là thư mục, vượt 25 MB hoặc sai định dạng ngay từ đầu.'),
          tr('Sửa hiển thị và đồng bộ Telegram: avatar channel mới tự tải, danh sách hội thoại có last message đúng sau tải tay, queue recovery không mất sau restart.'),
          tr('Sửa Telegram service message để hiển thị tên thành viên tham gia qua link mời; callback join request có schema config đầy đủ.'),
          tr('Sửa Telegram Bot polling conflict và tất cả action Bot kiểm tra `ok` từ Telegram trước khi phản hồi kết quả vào workflow.'),
          tr('Sửa Zalo gửi ảnh: kiểm tra file, định dạng và kích thước ảnh trước khi tạo payload; GIF không còn gửi nhầm endpoint ảnh.'),
          tr('Sửa chọn media Facebook từ thư viện bằng cả Facebook ID của tài khoản; event sticker không còn áp local path nhầm giữa các account.'),
          tr('Sửa màn hình trống sau khi Windows resume ở môi trường phát triển: khi Vite localhost báo `ERR_NETWORK_IO_SUSPENDED`, Electron chờ network hồi phục rồi tải lại renderer có giới hạn thay vì lặp vô hạn.'),
        ],
      },
      {
        category: 'removed',
        items: [
          tr('Bỏ toàn bộ premium gating, cache, badge, thông báo và luồng thanh toán cũ của tính năng quét thành viên nhóm Zalo.'),
          tr('Bỏ các component giới thiệu affiliate và thanh toán QR không còn dùng.'),
          tr('Bỏ retry E2EE sang REST và fallback group qua bridge của Facebook để ngăn gửi tin nhắn trùng.'),
          tr('Bỏ section Telegram riêng trong workflow; node Telegram Bot nằm trong nhóm Kích hoạt và Hành động chung.'),
        ],
      },
    ],
  },
  {
    version: '26.8.5',
    date: '08/2026',
    type: 'minor',
    highlights: [
      tr('👥 Telegram CRM nâng cấp chiến dịch gửi tin hàng loạt — Chi tiết liên hệ chỉnh sửa, thành viên nhóm, quản lý chiến dịch'),
      tr('📨 Chuyển tiếp tin nhắn — Đa tài khoản, đa nền tảng (Zalo ↔ Telegram ↔ Facebook)'),
      tr('🏷️ Zalo gợi ý danh thiếp — Tự động gợi ý khi gõ SĐT, copy SĐT'),
      tr('💬 @mention chính xác hơn — Bắt @mention trong tin nhắn ảnh kèm text và bỏ false trigger sai dạng @@'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Chuyển tiếp đa tài khoản — Dropdown chọn tài khoản gửi, avatar + ChannelBadge đồng bộ sidebar'),
          tr('Chuyển tiếp đa nền tảng — Zalo→Telegram, Telegram→Zalo, Facebook→Zalo, v.v.'),
          tr('Phân trang chuyển tiếp — Load 50/trang từ DB, infinite scroll + "Xem thêm"'),
          tr('Tìm kiếm DB chuyển tiếp — Debounce 300ms, query tên/SĐT/ID qua getContactsFiltered'),
          tr('Target selector "Theo thành viên nhóm" — Chọn nhóm, xem số thành viên, import khi xác nhận'),
          tr('Copy SĐT từ gợi ý danh thiếp — Icon copy bên cạnh SĐT trong suggestion bar'),
          tr('CRM Contact Detail — Chỉnh sửa chi tiết liên hệ (SĐT, giới tính, sinh nhật), hiển thị channel'),
          tr('Group Members Tab — Avatar dùng toLocalMediaUrl, cải thiện UI thành viên nhóm'),
          tr('Telegram Bot Commands — Menu lệnh khi chat với bot, Mini App WebView'),
          'Telegram Media Preview Workflow — Normalize media previews cho workflow engine',
          tr('Workflow Contact Picker — Nút xóa liên hệ trong chế độ đơn'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Phone regex SĐT — Fix từ 11 xuống 10 chữ số (0 + 9 digits)'),
          tr('getUserInfo response — Đọc changed_profiles[uid] thay vì response trực tiếp'),
          tr('linkifyText @mention — Highlight xanh, regex require ≥1 chữ/số sau @'),
          tr('Phân trang Nhóm chung — API page/limit thay vì load all'),
          tr('Lọc danh mục Nhóm chung — API categoryId thay vì client-side'),
          tr('sendOneForward — Đơn giản hóa, gửi đúng loại tin nhắn, không await phức tạp'),
          tr('Forward auth — Lấy auth + channel từ target account'),
          tr('TelegramUserListener — Nâng cấp lớn (469 lines), cải thiện message handling'),
          tr('ChatWindowBubbles — Cải thiện render media'),
          tr('TopBar — Cải thiện UI'),
          tr('AI assistant error logging — Chi tiết hơn khi LLM call thất bại'),
          tr('Database service — Thêm query methods mới'),
          tr('Adapters — Cải thiện Facebook, Telegram Bot, Telegram User adapters'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa @mention false trigger — indexOf-based detection, loại bỏ @, @@, @@@'),
          tr('Sửa regex phone — /0\\d{10}/ → /0\\d{9}/ (10 chữ số)'),
          tr('Sửa getUserInfo — changed_profiles[uid] thay vì response.displayName'),
          tr('Sửa Nhóm chung load — DB thay vì props'),
          tr('Sửa phân trang Nhóm chung — API total thay vì client length'),
          tr('Sửa linkifyText — /@\\w+/ match @@ → require ≥1 char'),
          tr('Sửa chuyển tiếp text/images — fire-and-forget, không await block'),
          tr('Sửa mention selection — Giữ caret, thay @query khi chọn, reopen suggestions'),
          tr('Sửa workflow contact picker — Nút xóa trong chế độ đơn'),
          tr('Sửa Telegram media preview — Normalize cho workflow engine'),
          tr('Sửa Title bar hiển thị sai trên macOS'),
          tr('Sửa nếu số điện thoại cuối danh sách bị "failed", chiến dịch sẽ không thông báo hoàn thành.')
        ],
      },
    ],
  },
  {
    version: '26.8.4',
    date: '08/2026',
    type: 'minor',
    highlights: [
      tr('🎬 Video Player inline — Xem video ngay trong app, hỗ trợ seek/scrub, auto-fix MP4 faststart'),
      tr('🤖 Telegram Bot Commands — Menu lệnh bot, Mini App WebView, inline buttons trên tin nhắn'),
      tr('💰 CRM nâng cấp — Quét nhóm premium hỗ trợ Affiliate'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('VideoPlayer modal — Xem video inline (giống Telegram), hỗ trợ play/pause, volume, progress bar, fullscreen, keyboard shortcuts (Space, Esc, F, Arrow keys)'),
          tr('Auto-fix MP4 không faststart — Tự động detect và chạy ffmpeg movflags +faststart cho video Telegram'),
          tr('Bot commands menu — Khi chat với Telegram bot, gõ / hiện menu lệnh, Enter để chọn, filter theo từ khóa'),
          tr('Telegram Mini App (WebView) — Mở Mini App trong modal iframe, auto prolong session mỗi 55s'),
          tr('Inline buttons trên tin nhắn — Parse và render ReplyInlineMarkup từ Telegram (url, webview, callback)'),
          tr('Bot detection (is_cov_bot) — Tự động nhận diện bot khi sync dialog hoặc nhận message mới'),
          tr('Refresh avatar contact — Thêm IPC refreshContactAvatar để tải lại avatar khi file bị mất'),
          'DB migration: contacts.is_cov_bot, menu_button, has_main_app + messages.inline_buttons',
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Bot menu button — Hiển thị nút Menu/Open/tên custom trước ô nhập tin nhắn dựa trên menu_button của bot'),
          tr('Open button cho bot có Main App — Hiển thị nút "Open" trên conversation list'),
          tr('Telegram username search chặt hơn — Bắt buộc phải bắt đầu bằng @ mới nhận diện là username'),
          tr('Avatar profile từ getUserProfile — Ưu tiên avatarUrl trước khi fallback avatar'),
          tr('Skip service messages từ channel chưa join — Filter service messages nếu membership state != member'),
          tr('Fallback DB membership check — Query DB để kiểm tra membership state khi không có chat object'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa lỗi GROUP_PRIVATE error spam — Không log warning khi getChannelDifference gặp lỗi CHANNEL_PRIVATE'),
          tr('Sửa lỗi reset is_cov_bot/has_main_app — Auto-reset giá trị cũ (0) về NULL để contacts được re-check'),
          tr('Sửa lỗi vô hiệu hóa LinkIcon import không cần thiết trong GlobalSearchPanel'),
        ],
      },
    ],
  },
  {
    version: '26.8.3',
    date: '08/2026',
    type: 'minor',
    highlights: [
      tr('📊 CRM nâng cấp — Xuất danh sách thành viên CSV, quản lý liên hệ chiến dịch, ưu tiên tìm kiếm theo từ khóa'),
      tr('🔍 Tìm kiếm tin nhắn nhanh — Gõ /1 ưu tiên mẫu có từ khóa /1 trước nội dung'),
      tr('⚡ Premium sync — Tự động dùng API quét nhóm khi tài khoản có Premium'),
      tr('👥 Thành viên nhóm — Luôn gọi getUserInfo lấy tên cho thành viên chưa có tên'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Nút "Xuất danh sách" thành viên nhóm — Export CSV với STT, Tên, UID, SĐT, Vai trò'),
          tr('Nút "Xuất danh sách" liên hệ chiến dịch — Export CSV với STT, Tên, UID, SĐT, Trạng thái, Thời gian gửi'),
          tr('Nút xóa liên hệ khỏi chiến dịch — Xóa từng liên hệ hoặc xóa tất cả (chỉ khi draft/tạm dừng)'),
          tr('Quét thành viên nhóm Zalo dùng API scan chung, không còn kiểm tra Premium hoặc ngày hết hạn'),
          tr('Event crm-contacts-changed — Tự động làm mới danh sách liên hệ sau khi thêm từ nhóm'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Tìm kiếm tin nhắn nhanh — Ưu tiên sắp xếp theo keyword trước nội dung (gõ /1 hiện /1 trước)'),
          tr('Xuất CSV — Dùng format ="..." cho UID và SĐT dài để Excel không chuyển sang scientific notation'),
          tr('Thông báo sau khi xuất CSV — Hiển thị toast thành công với số lượng liên hệ đã xuất'),
          tr('Bottom action bar nhóm — Luôn hiển thị 2 nút "Thêm vào chiến dịch" / "Thêm vào liên hệ", disable khi chưa chọn'),
          tr('getUserInfo fallback — Luôn gọi cho thành viên chưa có tên, bỏ ngưỡng 50%'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa lỗi file media tên kết thúc bằng dấu chấm — Windows không cho xóa/update file "filename."'),
          tr('Sửa lỗi gắn nhãn Zalo hàng loạt — Chia batch 50 liên hệ mỗi lần để tránh API limit'),
          tr('Sửa lỗi danh sách liên hệ chiến dịch không hiển thị ngay sau khi thêm SĐT'),
          tr('Sửa lỗi danh sách CRM không refresh sau khi thêm liên hệ từ nhóm'),
          tr('Sửa lỗi useRef temporal dead zone trong CRMPage'),
        ],
      },
    ],
  },
  {
    version: '26.8.2',
    date: '08/2026',
    type: 'minor',
    highlights: [
      tr('💬 Telegram reply/quote — Trả lời tin nhắn kèm trích dẫn nội dung gốc, @mention clickable mở profile'),
      tr('⚡ Chat ổn định hơn — Tải tin nhắn cũ bằng IntersectionObserver, phát hiện @mention chính xác, xóa cờ đã đọc tự động'),
      tr('💳 Thanh toán QR — Gia hạn tính năng quét nhóm ẩn tự động'),
      tr('🌐 Xây dựng kho Nhóm chung từ cộng đồng — Ai cũng có thể chia sẻ nhóm Zalo cho mọi thành viên sử dụng'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Tự động xác nhận thanh toán và cập nhật hạn Premium'),
          tr('Chia sẻ nhóm — Popup nhập link, validate bằng getGroupLinkInfo, chọn danh mục, ghi chú. 18 ngành nghề'),
          tr('Danh sách nhóm chung — Layout 2 bên (danh mục + nhóm), search bỏ dấu, phân trang, copy link'),
          tr('Telegram reply/quote — gửi tin nhắn trả lời kèm trích dẫn nội dung gốc, lưu quote_data vào DB'),
          tr('Telegram @mention clickable — nhấn @username mở profile Telegram trong trình duyệt'),
          tr('Workflow zalo.getMessageHistory đọc từ DB cục bộ thay vì gọi API Zalo — tránh lỗi 404/rate limit'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('backendService.ts — Thêm API payment + shared groups, map response snake_case → camelCase, header x-api-key'),
          tr('GroupMembersTab — Premium section với nút "Mua ngay" / "Gia hạn thêm" mở popup'),
          tr('ShareGroupModal — Auto-validate link khi mở, scrollable trên màn hình nhỏ'),
          tr('Chat — Dùng IntersectionObserver thay scroll event để tải tin nhắn cũ, ổn định hơn'),
          tr('Chat — Fallback retry cho hội thoại <20 tin không load được trang cũ'),
          tr('Phát hiện @mention chính xác hơn — dùng regex thay vì includes(), phân biệt @all/@allStar, dùng username cho Telegram'),
          tr('Xóa cờ @mention khi mở hội thoại — tự động unset has_mention flag'),
          tr('Avatar badge trong chế độ gộp trang to hơn, dễ nhìn hơn'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa lỗi Buffer is not defined + createCipheriv not available trong encryptBody'),
          tr('Sửa lỗi Telegram false "đã chỉnh sửa" — cập nhật reaction không còn set nhầm is_edited=1'),
        ],
      },
    ],
  },
  {
    version: '26.8.1',
    date: '08/2026',
    type: 'patch',
    highlights: [
      '🔧 Fix bug Telegram — edit message, reply quote, read sync, auto-read, self-sent message, unread count',
      tr('⚡ Workflow Telegram mở rộng — 3 trigger mới + 14 action mới, contact-picker cho tất cả fields'),
      tr('📌 Forum topic — đánh dấu đã đọc đúng topic (messages.ReadDiscussion), UI topic panel giống Telegram'),
      tr('🔐 Fix Zalo connect_failed — sửa 3 lỗi liên quan cookies encryption gây mất kết nối tài khoản sau khi update'),
    ],
    changes: [
      {
        category: 'fixed',
        items: [
          tr('Sửa lỗi Zalo connect_failed "Cookies tài khoản không hợp lệ" — decryptCookies có fast-path sai: base64 20+ chars không bắt đầu bằng U2Fsd bị skip, nhưng trên Windows DPAPI encrypt produces prefix khác. Giờ luôn gọi safeStorage.decryptString cho mọi base64 string'),
          tr('Sửa lỗi startupAllWorkspaces đọc Telegram accounts như Zalo — query SELECT thiếu filter channel, truyền Telegram session/bot token vào loginZalo gây JSON.parse fail. Giờ filter channel=zalo'),
          tr('Sửa lỗi ZaloService tạo connection mới thay vì reuse — authKey mismatch giữa plain cookies (QR login) và encrypted cookies (DB). ZaloService.initialize() giờ check connection hiện có theo zaloId trước khi tạo mới'),
          tr('Sửa lỗi Telegram edit message — field message/id đảo ngược trong editMessageParams gây lỗi API'),
          tr('Sửa lỗi reply quote không gửi kèm khi reply tin nhắn Telegram — TelegramUserAdapter bỏ qua param quote, giờ extract replyToMsgId từ JSON và truyền qua IPC'),
          tr('Sửa lỗi tin nhắn đọc trên Telegram không đồng bộ về app — UpdateReadHistoryOutbox thiếu event:seen emit nên renderer không nhận được read receipt'),
          tr('Sửa lỗi tự động đánh dấu đã đọc Telegram — ConversationList effect [activeAccountId] gọi handleSelect tự động khi chuyển tài khoản, gửi read receipt mà user chưa click'),
          tr('Sửa lỗi unread_count bị đảo ngược trong DB — SQL CASE WHEN ? = 0 increment cho tin nhắn từ mình thay vì từ người khác'),
          tr('Sửa lỗi tin nhắn self-sent không hiển thị last message — socket echo bị skip do INSERT OR IGNORE nhưng emit trực tiếp không đến renderer, giờ dùng socket handler flow đầy đủ'),
          tr('Sửa lỗi edit history và recalled content mất khi chuyển hội thoại — edit handler chỉ update content mà không set is_edited=1/edit_history, delete handler chỉ set msg_type=deleted mà không set is_recalled=1/recalled_content'),
          tr('Sửa lỗi Forum topic panel — unread badge không xóa khi click topic, bỏ icon circle màu cũ, redesign layout giống Telegram (title + time + badge trên 1 dòng)'),
          tr('Sửa lỗi forum topic read receipt — dùng messages.ReadDiscussion thay vì channels.ReadHistory (GramJS schema chưa hỗ trợ top_msg_id)'),
          tr('Sửa lỗi conversation list restore effect tự gửi read receipt — tách UI restore khỏi handleSelect, chỉ khôi phục state mà không gọi markAsRead'),
          tr('Sửa lỗi voice message Telegram — Bot listener gán msgType=thay vì voice, isVoiceType() thiếu check msgType=voice, VoiceBubble không load được từ attachments'),
          tr('Sửa lỗi caption trùng khi gửi file Telegram — InputMedia có caption + SendMedia cũng có message, giờ chỉ giữ message trong SendMedia'),
          tr('Sửa lỗi mimeType sai khi gửi file MTProto — hardcode video/mp4 và application/octet-stream, giờ dùng ALL_MIME map đầy đủ'),
          tr('Sửa lỗi Bot API send methods không lưu DB — sendVideo/sendDocument/sendAudio/sendVoice/sendAnimation/sendVideoNote/sendSticker giờ lưu message + emit event'),
          tr('Sửa lỗi .flac không nhận diện được — thêm vào AUDIO_EXTS, ALL_MIME, adapter extension checks'),
          tr('Sửa lỗi messageId > 2^31 gây crash — dùng client.sendFile() thay invoke(SendMedia), tự parse Message.id đúng 32-bit'),
          tr('Sửa lỗi gửi file/video từ library không hiện trong UI — emit từ sendFile + trigger background download trực tiếp'),
          tr('Sửa lỗi .webp bị detect thành sticker — fileType từ UI ưu tiên hơn media attributes khi detect msgType'),
          tr('Sửa lỗi avatar URL scheme media://local/ không load — normalize trong chatStore.setContacts()'),
          tr('Sửa lỗi socket echo không update msg_type — persistTelegramMessage luôn update msg_type từ echo, return updated khi merge attachments'),
          tr('Sửa lỗi addMessage không merge attachments — socket echo arrives nhưng UI store không update vì duplicate check skip'),
          tr('Sửa lỗi local-media:// không tìm thấy file thiếu extension — protocol handler tự thử .jpg/.png/.webp/.mp4/.ogg/.mp3'),
          tr('Sửa lỗi MessageMediaWebPage video lưu sai extension — getMediaExtension detect media type thật từ webpage content'),
          tr('Sửa lỗi MessageQueue không deduplicate temp message — adapter trả messageId nhưng queue check msgId, giờ trả cả hai'),
          tr('Sửa lỗi gửi file từ máy tính qua library cho Telegram — handleDirectFile luôn dùng ipc.zalo, giờ detect channel và dùng channelIpc'),
          tr('Sửa lỗi video caption không hiển thị — renderVideo trong ChatWindow dùng FBVideoThumb không có caption, giờ render caption dưới video'),
          tr('Sửa lỗi @username không parse trong tin nhắn — linkifyText chỉ handle URLs, giờ thêm @username parsing'),
        ],
      },
      {
        category: 'new',
        items: [
          tr('Workflow trigger: tg.trigger.unsend — kích hoạt khi tin nhắn bị thu hồi trên Telegram'),
          tr('Workflow trigger: tg.trigger.groupEvent — kích hoạt khi thành viên vào/rời nhóm Telegram'),
          tr('Workflow trigger: tg.trigger.message nâng cấp — thêm chatType filter (all/user/group/channel/topic), contact picker cho chatId và fromId, keyword mode đầy đủ'),
          tr('Workflow action: tg.markAsRead — đánh dấu đã đọc hội thoại Telegram'),
          tr('Workflow action: tg.markTopicAsRead — đánh dấu forum topic đã đọc (messages.ReadDiscussion)'),
          tr('Workflow action: tg.sendSticker — gửi sticker từ sticker set'),
          tr('Workflow action: tg.sendTyping — hiển thị trạng thái đang gõ'),
          tr('Workflow action: tg.addMember / tg.removeMember — thêm/xóa thành viên nhóm'),
          tr('Workflow action: tg.blockUser / tg.unblockUser — chặn/bỏ chặn người dùng'),
          tr('Workflow action: tg.changeGroupName — đổi tên nhóm Telegram'),
          tr('Workflow action: tg.leaveGroup — rời khỏi nhóm Telegram'),
          tr('Workflow action: tg.exportInviteLink — lấy link mời tham gia nhóm'),
          tr('Workflow action: tg.createForumTopic — tạo topic mới trong nhóm Telegram Forum'),
          tr('Contact picker cho workflow — tất cả input chọn hội thoại/nhóm/người dùng dùng popup contact-picker, tự lọc theo kênh Telegram (channel: telegram_user)'),
          tr('Bulk assign local label — transaction-based bulk insert thay vì hàng nghìn IPC calls riêng lẻ, nhanh hơn ~100x'),
        ],
      },
    ],
  },
  {
    version: '26.8.0',
    date: '08/2026',
    type: 'major',
    highlights: [
      tr('🤖 Tích hợp Telegram Bot + Telegram User (beta) — gửi/nhận tin nhắn, ảnh, video, file, quản lý nhóm'),
      tr('🌐 Workflow hỗ trợ Telegram Bot + Telegram User — trigger workflow từ tin nhắn, gửi tin nhắn tự động qua node'),
      tr('🔗 Link trong tin nhắn hiển thị xanh + gạch chân, click mở trình duyệt bên ngoài'),
      tr('📜 Sửa lỗi chập chờn scroll nhảy khi tải tin nhắn cũ'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Tích hợp Telegram Bot (beta) — kết nối qua bot token, polling tin nhắn mới, gửi text/ảnh/video/file/audio/sticker/voice/GIF, quản lý nhóm (admin, kick, pin, đổi tên, đổi avatar)'),
          tr('Tích hợp Telegram User (beta) — kết nối qua MTProto, đồng bộ tin nhắn real-time, hỗ trợ forum/topics, gửi reaction, edit, forward, unsend'),
          tr('Workflow hỗ trợ Telegram Bot + Telegram User — trigger workflow từ tin nhắn, gửi tin nhắn tự động qua node'),
          tr('Link clickable trong tin nhắn — detect URL (http/https/www/domain), hiển thị xanh gạch chân, click mở trình duyệt bên ngoài (shell.openExternal)'),
          tr('Username cho tài khoản Telegram — hiển thị @username thay vì SĐT (Telegram không có SĐT), lưu riêng field username trong account'),
          tr('Avatar fallback theo kênh — Sidebar hiện icon Zalo/Facebook/Telegram khi không có avatar, giống Dashboard'),
          tr('Telegram Bot health check + auto-reconnect — check bot có đang polling không mỗi 60s, nếu disconnect thì startBot lại'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Gửi ảnh/file/video cho Telegram Bot — dùng fs.createReadStream cho local file (trước đây chỉ hỗ trợ URL)'),
          tr('TelegramBotAdapter.sendAttachment routing đúng theo file type — image→sendPhoto, video→sendVideo, audio→sendAudio, file→sendDocument'),
          tr('Sửa lỗi "An object could not be cloned" khi gọi getActiveBots — strip non-serializable properties (functions, circular refs) trước khi trả qua IPC'),
          tr('Contact mới từ Telegram hiện ngay trong danh sách — trước đây chỉ lưu DB, không cập nhật Zustand store'),
          tr('Avatar Telegram Bot/User được fetch và cập nhật vào UI — emit db:unreadChanged sau khi download avatar để trigger refresh'),
          tr('Telegram User fetchNewContactAvatar emit đúng source — trước đây emit không có source bị filter bỏ'),
          tr('reconnectAllTelegramAccounts dùng đúng field — botUsername từ acc.username, botFirstName từ acc.full_name'),
          tr('Tải tin nhắn cũ không nhảy vị trí scroll — dùng useLayoutEffect thay vì useEffect + requestAnimationFrame, restore scrollTop đồng bộ trước khi paint'),
          tr('Hiển thị "Không có hội thoại" ngay khi load xong mà không có data — trước đây skeleton hiện 8s mới chuyển'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa lỗi Telegram Bot/User tự đánh dấu đã đọc dù chưa đọc — thêm channelIpc.markAsRead() cho non-Zalo channels trong auto-read flow (incoming message + window focus)'),
          tr('Sửa lỗi link trong tin nhắn mở trong app thay vì trình duyệt — thêm e.preventDefault() trước shell.openExternal'),
          tr('Sửa lỗi gửi ảnh từ clipboard/thư viện không hoạt động cho Telegram Bot — isNonZalo fallback nhầm vào Facebook IPC, đổi thành isTelegram check trước'),
          tr('Sửa lỗi Telegram Bot không tự kết nối khi mở app — reconnectAllTelegramAccounts dùng sai field (acc.full_name thay vì acc.username cho botUsername)'),
          tr('Sửa lỗi avatar Sidebar hiện ảnh rỗng khi URL lỗi — onError ẩn img + retry fail → xóa avatar_url để fallback sang channel icon'),
          tr('Sửa lỗi ConversationList skeleton 8s khi không có contact — setInitialLoading(false) ngay khi load trả về 0 item'),
          tr('Sửa lỗi "An object could not be cloned" khi gọi telegram:getActiveBots — account object chứa _inboxConsumer (function) không serialize được qua IPC'),
          tr('Sửa lỗi scroll nhảy khi tải tin nhắn cũ — requestAnimationFrame chạy sau paint, bị race condition với browser layout; đổi sang useLayoutEffect chạy trước paint'),
        ],
      },
    ],
  },
  {
    version: '26.7.5',
    date: '07/2026',
    type: 'minor',
    highlights: [
      tr('⚡ Chat mượt hơn — bỏ status indicator trên boss mode, tối ưu scroll'),
      tr('🤖 AI chat được lưu vào DB — đổi hội thoại quay lại vẫn giữ lịch sử chat AI, cache trợ lý theo từng thread'),
      tr('🔧 Sửa lỗi Reaction hiển thị 2 lần, không lưu DB, không hiển thị khi đổi hội thoại'),
      tr('🔧 Sửa lỗi "Lỗi lưu workflow" khi dùng kịch bản mẫu'),
      tr('🔍 Tìm kiếm hội thoại hoạt động ở chế độ employee'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Lưu lịch sử chat AI vào DB — bảng ai_conversations + ai_conversation_messages, tự động tạo conversation per (thread + assistant), auto-set title từ tin nhắn đầu'),
          tr('Cache trợ lý AI theo từng hội thoại — chọn assistant ở thread A → chuyển thread B → quay lại thread A → tự động restore assistant đã chọn (persist qua localStorage)'),
          tr('Tìm kiếm hội thoại ở chế độ nhân viên — GlobalSearchPanel gọi DataAccessor.searchConversations() qua boss API khi employee mode, merge với kết quả local'),
          tr('Batch query messages theo IDs — thêm getMessagesByIds IPC, giảm N individual IPC calls thành 1 batch call khi load reply quotes'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Gửi tin nhắn nhanh hơn — textarea clear ngay lập tức khi Enter (không đợi setTimeout), bỏ redundant updateStatus trong MessageQueue.enqueue'),
          tr('Ẩn send status indicator (pending/sending/sent/failed) trên boss mode — boss gửi trực tiếp qua Zalo rất nhanh, không cần hiện status; employee mode vẫn giữ'),
          tr('Tối ưu click hội thoại — bỏ activeThreadId dependency khỏi useZaloEvents useEffect (14+ listeners không còn unsub/resub mỗi lần đổi thread)'),
          tr('sendSeenForThread nhận lastMsg từ caller — bỏ redundant DB query khi mở hội thoại'),
          tr('Gộp Zustand updates trong handleSelect — 3-4 setState riêng biệt → 1 useChatStore.setState()'),
          tr('Giảm verbose logging trong DatabaseService.getMessages — bỏ log từng video/fb message chi tiết'),
          tr('Tối ưu scroll — gộp 5 scroll mechanisms thành 1 scrollToBottom() controller duy nhất, dùng stable-height detection thay vì 200ms heuristic'),
          tr('Trang tin nhắn: 50 → 20 tin/trang — load nhanh hơn, ít render hơn'),
          tr('Load tin nhắn cũ ổn định hơn — IntersectionObserver sentinel thay vì atTop state (không bị stale do React batching)'),
          tr('clearDraft: di chuyển IPC call ra ngoài Zustand set() callback — state update thuần, không bị block bởi IPC setup'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa lỗi Reaction hiển thị 2 lần trên boss — bỏ UI update cho self-reactions (handleReact đã optimistic update), chỉ persist DB'),
          tr('Sửa lỗi Reaction không lưu DB ở employee mode — parameter mismatch icon vs emoji trong databaseIpc handler'),
          tr('Sửa lỗi Reaction hiển thị 2 lần ở employee mode — REST handler emit event:reaction ngược lại renderer tạo vòng lặp'),
          tr('Sửa lỗi chat.reaction chạy qua message listener tạo duplicate — thêm filter bỏ chat.reaction trong ZaloLoginHelper'),
          tr('Sửa lỗi "Lỗi lưu workflow" khi dùng kịch bản mẫu — else gắn nhầm vào if (res.webhookToken) thay vì if (res?.success)'),
          tr('Sửa lỗi scroll không xuống đáy khi mở hội thoại — messagesReady gate quá sớm, race condition giữa 5 scroll mechanisms'),
          tr('Sửa lỗi load tin nhắn cũ lúc tự load lúc không — atTop state bị stale, thay bằng IntersectionObserver sentinel'),
          tr('Sửa lỗi clearDraft gọi IPC bên trong Zustand set() callback — anti-pattern, di chuyển ra ngoài'),
        ],
      },
    ],
  },
  {
    version: '26.7.4',
    date: '07/2026',
    type: 'patch',
    highlights: [
      tr('🚀 Cập nhật không bắt buộc update bản mới — nút "New version" trên TopBar, xác nhận trước khi tải, tổng hợp ghi chú từ nhiều phiên bản'),
      tr('📱 Chuyển tiếp ảnh/file/video hoạt động đúng với workspace employee — dùng native forward API khi không có file local'),
      tr('🔄 Nhân viên tự kết nối lại — heartbeat không dừng khi mất mạng, tự phục hồi khi có mạng'),
      tr('📄 CRM phân trang tối ưu — bỏ chọn tất cả hàng loạt, thêm nhảy trang + chọn số dòng/trang'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Hệ thống cập nhật mới: không tự động tải, hiển thị nút "New v{version}" trên TopBar cạnh phiên bản hiện tại'),
          tr('Popup xác nhận cập nhật: hiện ghi chú phát hành (tổng hợp từ GitHub nếu bỏ qua nhiều phiên bản), nút "Cập nhật ngay" / "Để sau"'),
          tr('macOS: popup hiển thị link tải Apple Silicon + Intel DMG + nút thử cập nhật tự động'),
          tr('Dashboard: thêm nút "Thêm tài khoản" (giống sidebar) — mở AddAccountModal ngay từ Dashboard'),
          tr('CRM phân trang: nút số trang + nhảy đến trang + chọn 50/100/200/500 dòng mỗi trang'),
          tr('Quét thành viên nhóm: hiển thị role Trưởng nhóm / Phó nhóm khi quét qua backend API (lấy từ getGroupLinkInfo)'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Loại bỏ bắt buộc cập nhật: bỏ autoDownload, autoInstallOnAppQuit, đếm ngược tự restart, hệ thống hoãn (postpone)'),
          tr('Ghi chú phát hành: tự động fetch từ GitHub API, tổng hợp tất cả phiên bản giữa phiên bản hiện tại và mới'),
          tr('CRM danh sách liên hệ: bỏ nút "Chọn tất cả" toàn bộ — tránh lag khi 10-50k dòng, chỉ chọn theo trang'),
          tr('Nhân viên tunnel: heartbeat tiếp tục chạy khi disconnected — mỗi 15s thử lại, tự reconnect khi boss reachable'),
          tr('Dashboard: search input nằm cùng hàng với "Kéo thả để sắp xếp thứ tự" để gọn hơn'),
        ],
      },
    ],
  },
  {
    version: '26.7.3',
    date: '07/2026',
    type: 'minor',
    highlights: [
      tr('🔍 CRM Quét thành viên nhóm — quét toàn bộ thành viên từ nhóm Zalo, lưu vào CRM để chạy chiến dịch'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('CRM tab "Quét thành viên" (Premium) — dán link nhóm Zalo, quét thành viên nhóm ẩn/chờ duyệt, hiển thị tên + avatar + UID, tự động lưu vào DB'),
        ],
      },
    ],
  },
  {
    version: '26.7.2',
    date: '07/2026',
    type: 'minor',
    highlights: [
      tr('🔧 Employee mode: sửa lỗi kết nối đến BOSS'),
      tr('⚡ Optimistic Messages: hiển thị tin nhắn ngay khi bấm gửi, không chờ API xác nhận — chat mượt hơn hẳn'),
      tr('🔄 Message Queue: hàng đợi gửi tin thông minh — FIFO, retry tự động, timeout, gửi đa hội thoại song song'),
      tr('🖼️ Gửi nhiều ảnh: preview ngay lập tức, webhook xác nhận từng ảnh, không giật khi chuyển ảnh'),
      tr('🪝 Avatar Retry: tự động nạp lại avatar khi lỗi 403/hết hạn — áp dụng cho cả danh sách chat, sidebar, header'),
      tr('📋 ERP Tasks cho nhân viên: xem/sửa/xoá task qua REST API, tổng quan công việc hoạt động đầy đủ'),
      tr('🔐 ERP Phân quyền: nhân viên chỉ thấy task mình liên quan (giao/theo dõi/tạo), admin xem tất cả'),
      tr('🖼️ Quick Message ảnh: nhân viên upload ảnh lên Boss trước khi lưu — hiển thị đúng ở mọi phía'),
      tr('🔒 Fix Ctrl+Shift+L: phím tắt khoá app hoạt động ngay sau khi bật bảo mật, không cần reset app'),
      tr('🏷️ Workflow: node Đổi tên gợi nhớ Zalo — hỗ trợ biến động, tự cập nhật DB + broadcast cho nhân viên'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('MessageQueue — hệ thống gửi tin nhắn optimistic: hiển thị temp message ngay, enqueue vào hàng đợi, gửi background'),
          'Optimistic message fields: send_status (pending/sending/sent/received/failed/timeout), real_msg_id, temp_id, media_type, upload_progress',
          tr('Status indicators trên bong bông tin: ⏳ pending, ↻ sending, ✓ sent, ✗ failed với nút Gửi lại'),
          tr('buildZaloAuth() helper — chuẩn hóa auth object, luôn kèm accountId để resolveZaloId fallback đúng khi nhiều connections'),
          tr('Avatar retry utility (avatarRetry.ts) — debounce 5 phút, tự detect Zalo/Facebook, retry getUserInfo hoặc refreshContactAvatar'),
          tr('Tách ChatWindowBubbles.tsx từ ChatWindow.tsx — giảm kích thước file, dễ maintain'),
          tr('Tách emojiUtils.ts, messageParser.ts, messageTypeUtils.ts, videoUtils.ts ra lib/chat/'),
          tr('ForwardMessageModal, CreatePollDialog, NoteViewModal, PollBubble, FriendRequestBar, ReactionComponents tách thành component riêng'),
          'ERP Tasks REST API cho employee: 12 endpoints (CRUD task, project, assign, watcher, comment, checklist)',
          'ERP Calendar/Profiles/Departments REST API cho employee mode',
          'DataAccessor.erpProjects/Tasks/CreateTask/UpdateTask/DeleteTask/MyInbox/CalendarEvents...',
          tr('Workflow node zalo.changeAliasName — đổi tên gợi nhớ bạn bè Zalo, hỗ trợ biến {{ $trigger.fromName }}, tự cập nhật DB + broadcast nhân viên'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Gửi text/link/like/ảnh/file/video/voice: enqueue vào MessageQueue thay vì await trực tiếp — input không bị block'),
          tr('Gửi nhiều ảnh: preview batch temp giữ nguyên khi upload, webhook đếm ảnh nhận về, xóa temp khi ảnh đầu tiên xác nhận'),
          tr('Gửi ảnh từ thư viện (LibraryPickerModal): tạo temp preview trước khi gửi, enqueue vào MessageQueue'),
          tr('Thư viện ảnh: ưu tiên local path (Boss) hơn HTTP URL (Employee) khi hiển thị thumbnail'),
          tr('Dedup tin nhắn gửi: match bằng real_msg_id trước (chính xác), fallback content text (backward compat)'),
          tr('useZaloEvents + useChatEvents: cập nhật send_status=received khi webhook xác nhận, báo MessageQueue khi nhận self-image'),
          tr('Tất cả UI components chuyển từ inline auth object → buildZaloAuth() — đảm bảo accountId luôn có'),
          tr('Scroll vào hội thoại: đồng bộ trong useLayoutEffect trước khi browser paint — hết giật'),
          tr('erpTaskStore/erpEmployeeStore/erpCalendarStore: tất cả actions dùng DataAccessor khi employee mode'),
          tr('TaskEditorDrawer: load/save/comment/checklist qua DataAccessor — employee mở chi tiết task từ Boss DB'),
          tr('ERP phân quyền: employee chỉ thấy task mình liên quan (assignee/watcher/reporter), admin xem tất cả'),
          tr('Quick Message ảnh: employee upload ảnh lên Boss trước khi lưu QM — hiển thị đúng ở mọi phía'),
          tr('ERP Menu: event permissionUpdate bypass throttle 60s — nhân viên nhận ERP role ngay khi Boss bật quyền'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa lỗi giật khi vào hội thoại đã cached — scroll xuống đáy trước khi paint, không thấy content nhảy'),
          tr('Sửa lỗi gửi 2 ảnh nhưng hiện 3 ảnh — xóa batch temp ngay khi webhook đầu tiên đến'),
          tr('Sửa lỗi thumbnail thư viện hiển thị URL sai trên Boss — ưu tiên local-media:// thay vì HTTP API'),
          tr('Sửa lỗi avatar 403 không tự nạp lại — retry tự động cho cả Zalo và Facebook contacts'),
          tr('Sửa lỗi Blocked zalo:getPinConversations khi nhiều connections — buildZaloAuth luôn kèm accountId'),
          tr('Sửa lỗi gửi ảnh từ thư viện không có preview — tạo temp message trước khi enqueue'),
          tr('Sửa lỗi không scroll xuống cuối khi gửi ảnh từ LibraryPickerModal — thêm scrollToBottom event'),
          tr('Sửa lỗi có thể MẤT DỮ LIỆU KHI UPDATE: đóng DB hoàn toàn trước khi NSIS installer chạy (trước đó chỉ flush WAL nhưng không close → file bị lock → silent fallback sang :memory: trống)'),
          tr('Sửa lỗi ERP Menu không hiển thị cho nhân viên — thêm event permissionUpdate, fix INSERT erp_employee_profiles'),
          tr('Sửa lỗi Tổng quan công việc hiển thị 0 task — routing conflict: inbox bị regex tasks/{id} nuốt, đổi thứ tự routes'),
          tr('Sửa lỗi TaskInboxPage loadInbox params lệch — bỏ employeeId thừa từ code cũ JOIN'),
          tr('Sửa lỗi Quick Message ảnh không hiển thị ở employee — upload lên Boss trước khi lưu, dùng toLocalMediaUrl'),
          tr('Sửa lỗi Blocked getPinConversations khi nhiều connections — buildZaloAuth luôn kèm accountId'),
          tr('Fix Ctrl+Shift+L không hoạt động sau khi bật bảo mật trong Cài đặt — App.tsx + TopBar giờ lắng ngự sự kiện lockScreen:changed realtime')
        ],
      },
    ],
  },
  {
    version: '26.7.1',
    date: '07/2026',
    type: 'patch',
    highlights: [
      tr('🔧 Employee mode: RestQueryService init sớm — fix "Chưa kết nối tới BOSS" khi mới mở app'),
      tr('📹 Video/file employee: stream trực tiếp từ boss URL, không chờ download hết mới mở'),
      tr('🎨 Theme: Sửa icon emoji sang SVG để đảm bảo tương thích với mọi thiết bị, màu tin nhắn sửa lại phù hợp hơn.'),
    ],
    changes: [],
  },
  {
    version: '26.7.0',
    date: '07/2026',
    type: 'major',
    highlights: [
      tr('🏛️ Kiến trúc mới: thay sync data toàn bộ bằng REST API — Employee gọi dữ liệu qua Boss theo từng request, ổn định & bảo mật hơn'),
      tr('📁 Thư viện Media dùng chung — ảnh/file/video có thư mục, upload, tìm kiếm, chọn nhanh khi chat'),
      tr('📡 Socket.IO thay SSE — kết nối realtime giữa Boss & Employee ổn định hơn, ít mất kết nối'),
      tr('⚡ PageLoading toàn app — skeleton loading cho employee mode, không còn màn hình trắng khi chờ REST API'),
      tr('🔁 Kết nối Boss linh hoạt — popup reconnect, ngắt kết nối, lưu mật khẩu, hiển thị latency'),
      tr('📦 Media Cache tự động — employee xem ảnh/video từ workspace cache, download background từ Boss'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Thư viện Media (Library): quản lý ảnh/file/video tập trung, có thư mục, upload qua multipart, thumbnail tự động, chọn từ library khi chat'),
          tr('DataAccessor — lớp trung gian routing UI → IPC hoặc REST API tuỳ mode, không sửa UI component'),
          'REST API cho employee: /api/query/* (read), /api/command/* (write), /api/boot (init), /api/media/* (file), /api/library/*, /api/search/*',
          tr('RestQueryService — REST client cho employee, tự động health check, onStatusChange callback, cache'),
          tr('RestApiHandlers (986 dòng) — 50+ handler: messages, contacts, labels, flags, pins, notes, workflows, campaigns, AI, analytics, library...'),
          'MediaCacheService — cache media local cho employee, cascade: workspace → cache → Boss → CDN',
          tr('EmployeeCache — in-memory cache conversations/messages/labels cho employee, SSE push tự update'),
          tr('Socket.IO — kết nối realtime giữa Boss & Employee thay SSE, attach cùng HTTP server relay'),
          tr('PageLoading component — skeleton loading 4 variants (full/inline/skeleton/overlay), dùng xuyên suốt app'),
          tr('EmployeeSettings: thiết kế lại với tabs Employees/Relay, quick actions start/stop tunnel, search nhân viên, groups panel'),
          tr('TopBar: popup reconnect Boss, ngắt kết nối, lưu mật khẩu localStorage, hiển thị latency real-time'),
          'Database: FTS5 full-text search migration, media library tables, withDbPathAsync method',
          tr('Group member info auto-fetch — khi có tin nhắn nhóm từ sender chưa có tên/avatar, tự getUserInfo từng người, throttle 60s'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Xoá cơ chế sync data toàn bộ (syncIpc.ts) — employee không cần chờ sync hàng GB khi vào app'),
          tr('HttpRelayService viết lại lớn: REST API routing, REST cache 1.5s, Socket.IO, xoá sync endpoints'),
          tr('Tất cả UI components chuyển từ ipc.db.xxx → DataAccessor (messages, contacts, labels, notes, analytics, workflow, AI, integration...)'),
          tr('Dashboard: loading state với PageLoading, xoá nút "Đồng bộ từ Boss" cũ'),
          tr('ChatWindow: PageLoading khi load thread, cascade media URL cho employee, fetch thành viên nhóm tự động'),
          'MessageBubbles: cascade URL workspace cache → Boss → CDN, employee sticker loading',
          tr('MediaSection: dùng DataAccessor, reload labels/media khi có change'),
          tr('AnalyticsPage: DataAccessor + PageLoading thay skeleton local cũ'),
          tr('EmployeeLoginScreen: xoá sync progress UI, dùng RestQueryService login'),
          tr('HttpClientService: tái cấu trúc giảm từ 576 xuống ~200 dòng'),
          tr('fileIpc: media:resolveUrl với cache-first, kiểm tra workspace media directory trước'),
          tr('EventBroadcaster: thêm 10+ event mới (library, unread, conversationDeleted, contactProfileUpdated, tagChanged...)'),
          tr('DatabaseService: thêm Logger.log cho getMessages để debug employee routing'),
          tr('WorkflowList: dùng DataAccessor cho employee, cache tránh redundant load'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa lỗi employee không load được media local — cascade URL qua workspace cache → Boss → CDN'),
          tr('Sửa lỗi employee login mất token khi restart — lưu & restore từ workspace'),
          tr('Sửa lỗi SSE half-open socket không phát hiện — Socket.IO quản lý connection lifecycle'),
          tr('Sửa lỗi group member hiển thị UID thay vì tên — auto-fetch getUserInfo từng member'),
        ],
      },
    ],
  },
  {
    version: '26.6.7',
    date: '06/2026',
    type: 'minor',
    highlights: [
      tr('🌐 Workflow: thêm node Webhooks - nhận và xử lý HTTP request từ bên thứ ba, kích hoạt luồng tự động'),
      tr('🧩 Kho template Webhooks - nhiều mẫu có sẵn để tích hợp nhanh với các dịch vụ ngoài'),
      tr('📍 Hiển thị tin nhắn địa chỉ trên Zalo - parse toạ độ, hiện địa chỉ cụ thể kèm link Google Maps'),
      tr('👥 Sidebar trái: chế độ xem danh sách tài khoản đầy đủ, hỗ trợ tìm kiếm nhanh'),
      tr('🏷️ Lọc nhãn hội thoại nâng cao - chọn "Tất cả" hoặc "Một trong" các nhãn đã chọn'),
      tr('📤 Chiến dịch CRM: random delay giữa các tin nhắn và giữa các liên hệ - tránh spam, tự nhiên hơn'),
      tr('🐛 Sửa lỗi kéo chọn nhiều tin nhắn trong chế độ chọn - thêm phím ESC để thoát nhanh'),
      tr('🐛 Sửa lỗi trình xem ảnh hiện lại sau khi đóng nhanh'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Workflow: node Webhooks - nhận HTTP request (GET/POST/PUT/DELETE) từ hệ thống bên thứ ba, parse body JSON/form-data, truyền biến động vào workflow, phản hồi status tuỳ chỉnh'),
          tr('Kho template Webhooks - các mẫu có sẵn: webhook đơn giản, xác thực signature, tích hợp webhook từ các dịch vụ phổ biến'),
          tr('Hiển thị tin nhắn địa chỉ Zalo - parse toạ độ (lat/lng) từ nội dung tin nhắn, hiển thị tên địa điểm + địa chỉ cụ thể + link mở Google Maps'),
          tr('Sidebar trái: chế độ xem danh sách tài khoản - hiển thị tất cả tài khoản dạng danh sách, tìm kiếm theo tên tài khoản, hỗ trợ nhiều tài khoản dễ quản lý'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Lọc nhãn hội thoại: bổ sung chế độ "Tất cả nhãn" (giao tất cả) và "Một trong các nhãn" (giao một) - linh hoạt hơn khi lọc hội thoại theo nhiều nhãn'),
          tr('Chiến dịch CRM: thêm random delay - cấu hình khoảng thời gian delay ngẫu nhiên giữa các tin nhắn và giữa các liên hệ, giúp chiến dịch tự nhiên hơn, tránh bị spam detection'),
          tr('Chế độ chọn nhiều tin nhắn: nhấn ESC để thoát khỏi chế độ chọn nhanh'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa lỗi kéo chọn tin nhắn (drag-select) không hoạt động đúng trong chế độ chọn nhiều tin'),
          tr('Sửa lỗi trình xem ảnh bị hiển thị lại lần nữa sau khi đóng nhanh - race condition giữa sự kiện đóng và mở ảnh mới'),
        ],
      },
    ],
  },
  {
    version: '26.6.6',
    date: '06/2026',
    type: 'minor',
    highlights: [
      tr('⌨️ Nâng cấp phím tắt hội thoại: Tab chuyển hội thoại, Ctrl+P ghim, Ctrl+F tìm tin, Ctrl+K tìm hội thoại, Ctrl+N ghi chú, Ctrl+S AI, Ctrl+I thông tin, Ctrl+T tag nhanh'),
      tr('⌨️ Chuyển tài khoản nhanh: giữ Ctrl+Tab → overlay chọn nick, thả Ctrl để chọn, Esc thoát'),
      tr('📁 Tự động xoá media cũ - cài số ngày trong Cài đặt → Tài khoản, dọn mỗi đêm lúc 3AM'),
      tr('📡 Tăng ổn định khi gửi tin Facebook - chống trùng tin, xử lý link đúng, hạn chế mất kết nối'),
      tr('🤖 AI model tuỳ chỉnh - nhập model name bất kỳ cho 9Router & OpenRouter'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Phím tắt hội thoại: Tab/Shift+Tab chuyển hội thoại, Ctrl+P ghim/bỏ ghim, Ctrl+K tìm hội thoại, Ctrl+F tìm tin nhắn, Ctrl+N tạo ghi chú, Ctrl+S mở AI, Ctrl+I mở thông tin, Ctrl+T ẩn/hiện tag nhanh - kèm popup tra cứu'),
          tr('Chuyển tài khoản nhanh Ctrl+Tab: giữ Ctrl + Tab navigate, thả Ctrl để chọn, Shift+Tab prev, Esc thoát; hỗ trợ merged inbox mode (có thêm "Tất cả tài khoản")'),
          tr('Xoá tài khoản triệt để: 2 chế độ - (1) Xoá tất cả dữ liệu: xoá sạch tin nhắn, danh bạ, khách hàng, chiến dịch, workflow, file media; (2) Chỉ xoá tài khoản: giữ nguyên dữ liệu'),
          tr('Tự động xoá media cũ theo ngày - cài đặt số ngày riêng từng tài khoản, hệ thống tự dọn mỗi 3AM'),
          tr('AI: custom model input cho 9Router & OpenRouter - nhập model name bất kỳ, thêm model mới (Big Pickle, Nemotron 3 Ultra, North Mini Code)'),
          tr('Bridge Facebook: tự động kiểm tra bridge còn sống không, respawn nếu bị treo'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Tăng ổn định gửi tin Facebook: chống trùng tin nhắn khi bridge echo ngược, xử lý link/sticker đúng'),
          tr('Cải thiện kết nối Facebook: giảm tình trạng mất kết nối do overflow queue, tự động chuyển qua bridge'),
          tr('Settings: tách giao diện quản lý tài khoản riêng, thêm cài đặt xoá media cho từng tài khoản'),
        ],
      },
    ],
  },
  {
    version: '26.6.5',
    date: '06/2026',
    type: 'minor',
    highlights: [
      tr('🖱️ Kéo chuột chọn nhiều tin nhắn - giữ và kéo qua nhiều tin để chọn hàng loạt'),
      tr('✏️ Sửa tên gợi nhớ trực tiếp từ ChatHeader - popup sửa alias nhanh, đồng bộ Zalo API'),
      tr('🎞️ Facebook xử lý hiển thị tin nhắn trích dẫn, video, gif ổn định hơn'),
      tr('🤖 AI hỗ maxTokens tuỳ chỉnh, suggestions 1000 tokens - sử dụng 9Router mượt mà hơn'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Kéo chuột chọn nhiều tin nhắn: pointerdown → drag → pointerup để chọn range tin nhắn, suppress click ngay sau drag'),
          tr('Sửa tên gợi nhớ trực tiếp từ ChatHeader - popup AliasEditPopup, gọi changeFriendAlias + setContactAlias, đồng bộ realtime'),
          tr('Ghim hội thoại local cho Facebook & các kênh không có Zalo API pin - dùng local_pinned_conversations, hiển thị trong GroupInfoPanel + ConversationInfo'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Facebook GIF: phát hiện GifPlayback từ E2EE bridge (Go events.go), hiển thị GIF animation thay vì ảnh tĩnh, xử lý ảnh gửi trong container video (mimeType image/)'),
          tr('Facebook video: loading timeout 8s với thông báo "Tải thất bại", skip URL thumbnail ảnh giả (.jpg/.png), fallback att_* keys từ downloadNonE2EEAttachments'),
          tr('Facebook pre-fetch contact info: tự động lấy display_name + avatar từ HTML trước khi broadcast fb:onMessage, FE fallback nếu BE fetch fail'),
          tr('Facebook contact info trong broadcast: gửi kèm contactName + contactAvatar để UI không hiển thị UID/avatar trống'),
          tr('Facebook E2EE: await handleIncomingMessage trước khi download media - tránh race event:localPath đến trước message store'),
          tr('Facebook E2EE bridge buffer: tăng 1MB → 50MB hỗ trợ E2EE media download (FB limit ~25MB/file)'),
          tr('Facebook ensureConnected: safety net listener alive sai status, thêm waitForListenerReady async poll, không reconnect khi MQTT thực sự alive'),
          tr('Facebook session: REQUIRED_SESSION_FIELDS validate trong initSession, throw error nếu thiếu FacebookID'),
          tr('Facebook sendMessage: detect 1:1 bằng numeric threadId, parse structured AI response giống zalo.sendMessage'),
          tr('Facebook download: Referer facebook.com cho FB CDN (tránh 403), DEBUG_DOWNLOAD logging chi tiết'),
          tr('AI: parse response đa format (OpenAI chat completions, Completions API text, flat content, custom response), log debug keys nếu response empty'),
          tr('AI: truyền maxTokens qua ai:chat IPC, WorkflowAIDialog dùng maxTokens=5000, suggestions tăng 500→1000 tokens'),
          tr('Workflow Facebook send: parse structured AI response (JSON segments), auto-resolve typeChat từ trigger context'),
          tr('AI Assistant product dedup: tránh duplicate ID trong cùng batch khi ghim sản phẩm'),
          tr('Contact alias relay: chuyển persist alias lên trước persistRelayConversationEvent, forward trực tiếp đến renderer'),
          tr('ZaloEvents guard: fetchContactInfo và refreshContactAlias chỉ chạy cho Zalo contacts'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa lỗi hiển thị UID thay vì tên trên tin nhắn Facebook mới - pre-fetch contact info trước broadcast, FE fallback'),
          tr('Sửa lỗi race condition E2EE media download: event:localPath đến trước khi message có trong store → local_paths bị mất, video không play được'),
          tr('Sửa lỗi quote_data bị mất khi MQTT echo đến trước persistSentMessage - merge quote_data trong chatStore'),
          tr('Sửa lỗi Facebook group bridge attachments không parse được - parse attachments array từ bridge data cho non-E2EE group messages'),
          tr('Sửa lỗi alias không đồng bộ qua relay cho nhân viên - sắp xếp thứ tự xử lý channel, forward trực tiếp'),
          tr('Sửa lỗi AI chat không parse được response từ server không chuẩn OpenAI format - thêm fallback các format khác'),
          tr('Sửa lỗi E2EE ảnh gửi trong container video không hiển thị - Go bridge detect mimeType image/ trong video container'),
          tr('Sửa lỗi Facebook MQTT attachment ID âm (0, -1, -2) - synthetic ID dùng negative index thay vì hardcode 0'),
          tr('Sửa lỗi Facebook group video không tải được - fallback att_* keys khi tìm local_paths'),
          tr('Sửa lỗi E2EE download lỗi âm thầm - catch + log chi tiết, thông báo bridge không hỗ trợ media type'),
        ],
      },
    ],
  },
  {
    version: '26.6.4',
    date: '06/2026',
    type: 'minor',
    highlights: [
      tr('👤 Tự động refresh avatar Zalo khi khởi động - avatar không còn bị mờ/thiếu do CDN hết hạn'),
      tr('✏️ Facebook E2EE: hỗ trợ xem lịch sử chỉnh sửa tin nhắn - đánh dấu "đã chỉnh sửa" + nút "Xem nội dung cũ"'),
      tr('📞 Gợi ý danh thiếp Zalo từ SĐT trong khung chat - gõ số 0xx, tự động tra cứu và gửi danh thiếp khi Enter'),
      tr('🖼️ Danh thiếp Zalo cải tiến - nút "Kết bạn" trực tiếp, chọn được số điện thoại, click avatar mới mở profile'),
      tr('🚫 Facebook: admin message (pin, poll, đổi tên nhóm) hiển thị đúng dạng thông báo hệ thống'),
      tr('ℹ️ Tự động fetch thông tin user khi vào hội thoại mới - không còn thấy "Unknown" hay avatar mặc định'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Avatar Zalo tự động refresh khi khởi động app - kiểm tra avatar URL còn hạn không (HTTP HEAD), nếu expired thì gọi Zalo API lấy URL mới, cập nhật cả tên hiển thị'),
          tr('Facebook E2EE: hỗ trợ tin nhắn đã chỉnh sửa - lưu edit history, DB migration thêm cột edit_history + is_edited, IPC event fb:onEdit'),
          tr('Gợi ý danh thiếp Zalo khi gõ SĐT trong khung chat - detect pattern 0xx, debounce 800ms, tra cứu local DB + Zalo findUser API + getUserInfo, Enter để gửi danh thiếp thay vì text'),
          tr('Nút "Kết bạn" trên danh thiếp Zalo - kiểm tra trạng thái bạn bè (isFr/is_friend), gửi lời mời trực tiếp với tin nhắn mặc định'),
          tr('Facebook E2EE: xử lý unsend tin nhắn mã hoá - lưu nội dung gốc vào recalled_content'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Tự động fetch tên + avatar khi vào hội thoại mới thiếu thông tin (Zalo & Facebook) - áp dụng cho ChatHeader, ConversationInfo, và deep link/notification'),
          tr('Danh thiếp Zalo: click avatar mới mở profile (không block select text), hiển thị SĐT dùng PhoneDisplay (selectable)'),
          tr('Refresh alias dùng getAliasList (count=5000) thay vì gọi getUserInfo từng user - nhanh hơn, không tốn quota API'),
          tr('Facebook E2EE unsend: lưu nội dung gốc vào recalled_content để user có thể xem lại'),
          tr('Facebook: admin message (pin, poll, group info changes) hiển thị dạng system notification centered thay vì chat bubble'),
          tr('Cập nhật contact alias ngay lập tức trong Zustand store khi nhận từ employee relay - không cần chờ refresh'),
          tr('Load contacts từ DB khi nhận deep link - tránh hiển thị danh sách trống trước khi kịp load'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa lỗi admin text Facebook (pin, poll, đổi tên nhóm) hiển thị thành message bình thường - giờ là centered system notification'),
          tr('Sửa lỗi avatar Zalo bị mờ/thiếu khi CDN URL hết hạn - tự động HEAD check + refresh khi startup'),
          tr('Sửa lỗi không hiển thị tên contact khi vào hội thoại từ deep link / thông báo desktop - tự động fetch ngay sau khi navigate'),
          tr('Sửa lỗi Facebook alias không được update Zustand store khi nhận từ relay server'),
          tr('Sửa lỗi nhân viên click vào hội thoại không hiển thị tin nhắn (báo "Chưa có tin nhắn nào") - thêm zaloId vào params getMessageHistory và getUserInfo khi proxy sang Boss, giúp Boss resolve đúng tài khoản Zalo cần dùng'),
          tr('Sửa lỗi đồng bộ dữ liệu Boss → Nhân viên timeout với nhiều messages - tăng timeout requestFullSync từ 120s lên 600s, tăng timeout deltaSync từ 60s lên 600s'),
          tr('Sửa lỗi import messages quá chậm (INSERT từng dòng) - batch 200 rows/INSERT, giảm số lần gọi db.exec(), có fallback row-by-row nếu batch lỗi'),
          tr('Sửa lỗi sync thất bại im lặng - thêm retry 3 lần tự động + log lỗi chi tiết nếu sync không hoàn tất'),
          tr('Sửa lỗi upload media qua tunnel timeout với ảnh lớn - tăng timeout uploadMedia từ 60s lên 120s'),
          tr('Sửa lỗi upload nhiều ảnh/ file tuần tự - chuyển sang upload song song (Promise.all)'),
        ],
      },
    ],
  },
  {
    version: '26.6.3',
    date: '06/2026',
    type: 'minor',
    highlights: [
      tr('🐧 Hỗ trợ Ubuntu Linux (.AppImage + .deb) - CI/CD build tự động'),
      tr('📡 Kết nối Facebook ổn định hơn - tự động reconnect khi mất kết nối, timeout guard 15s'),
      tr('🤖 Workflow Zalo & Facebook gửi tin đến nhiều hội thoại cùng lúc, AI gợi ý thông minh hơn'),
      tr('📹 Xem video Facebook inline ngay trong chat - tách riêng với video Zalo'),
      tr('📤 Zalo nhân viên: tự động upload file ảnh/video/voice lên boss trước khi proxy'),
      tr('🐛 Sửa lỗi gửi tin Facebook 1:1, E2EE bridge timeout, video Zalo hiển thị sai'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('🐧 Hỗ trợ Ubuntu/Linux - build AppImage + .deb, CI/CD tự động trên GitHub Actions, hướng dẫn cài đặt cho Linux trong README'),
          tr('📹 Xem video Facebook inline ngay trong khung chat (FacebookVideoBubble) - không cần mở ứng dụng ngoài, hỗ trợ E2EE video'),
          tr('➕ Kết bạn Zalo trực tiếp từ kết quả tra cứu số điện thoại trong thanh tìm kiếm toàn cục'),
          tr('📦 Script build bridge E2EE đa nền tảng (build-bridge-e2ee.js) - tự động clone mautrix/meta, build cho Windows/Linux/macOS'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('📡 Facebook: tự động reconnect khi service bị mất khỏi ConnectionManager (getFBServiceOrReconnect) - không còn lỗi "Account not connected" khi mạng drop rồi online lại'),
          tr('⏱️ Facebook: timeout guard 15s cho gửi tin nhắn qua IPC - UI không bị treo vô hạn khi MQTT/API treo'),
          tr('🔄 Facebook gửi tin nhắn: routing thông minh - 1:1 ưu tiên E2EE bridge, group ưu tiên bridge MQTT, REST fallback'),
          tr('✅ Facebook ensureConnected() trước khi gửi - tránh gửi request qua kết nối đã chết'),
          tr('📤 Workflow Facebook: gửi text/ảnh đến nhiều hội thoại cùng lúc (threadIds array), hỗ trợ continueOnError'),
          tr('📤 Workflow Zalo: gửi message/image/file đến nhiều hội thoại cùng lúc (threadIds), hỗ trợ continueOnError'),
          tr('🤖 AI gợi ý tin nhắn: prompt instruction rõ ràng hơn, thêm fallback split câu nếu AI trả sai format'),
          tr('🔧 9Router AI: base URL placeholder sửa đúng (bỏ /v1) - tương thích với proxy 9Router'),
          tr('🔄 Workflow: phát hiện cycle trong topological sort - log cảnh báo node bị skip'),
          tr('🌐 Zalo IPC: resolveZaloId fallback khi auth không có cookies - gửi tin nhắn nhanh vẫn hoạt động'),
          tr('📤 Zalo IPC Employee: tự động upload file media (ảnh, video, voice) từ máy nhân viên lên boss trước khi proxy - file cục bộ của nhân viên không tồn tại trên boss'),
          tr('📦 Bridge E2EE: cập nhật dependencies (mautrix v0.28.1, libsignal v0.2.2, whatsmeow mới nhất)'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa lỗi gửi tin nhắn Facebook 1:1 không qua E2EE bridge khi thread chưa được đánh dấu E2EE'),
          tr('Sửa lỗi Facebook E2EE bridge connect timeout quá dài (120s → 30s) - không block group messaging'),
          tr('Sửa lỗi upload attachment Facebook timeout (120s → 60s) - giảm thời gian chờ khi upload'),
          tr('Sửa lỗi workflow Facebook sendImage không gửi được ảnh đến nhiều thread (thiếu vòng lặp)'),
          tr('Sửa lỗi video Zalo bị ảnh hưởng bởi logic Facebook video - tách riêng ZaloVideoBubble và FacebookVideoBubble'),
          tr('Sửa lỗi MessageInput không gửi được text và ảnh Facebook (chỉ hỗ trợ Zalo)'),
        ],
      },
    ],
  },
  {
    version: '26.6.2',
    date: '06/2026',
    type: 'minor',
    highlights: [
      tr('🔐 Đăng nhập Facebook bằng tài khoản + mật khẩu + xác thực 2FA - không cần cookie'),
      tr('🔔 Cài đặt thông báo và âm thanh riêng theo từng tài khoản - không cần chung tất cả'),
      tr('📡 Kết nối Facebook ổn định hơn - cải thiện duy trì phiên hoạt động'),
      tr('🤖 Trợ lý AI tích hợp thêm OpenRouter - thêm lựa chọn model AI giá rẻ hoặc miễn phí (author kungfu321)'),
      tr('🐛 Sửa lỗi kết nối model AI Free ở 9Router, workflow chuyển tiếp Zalo, xoá tài khoản còn sót kết nối, và kết nối Sapo'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Đăng nhập Facebook qua tài khoản + mật khẩu + secretKey 2FA - hỗ trợ xác thực hai yếu tố, không cần phải lấy cookie thủ công'),
          tr('Cài đặt thông báo góc màn hình và âm thanh theo từng tài khoản riêng biệt - mỗi tài khoản có thể tuỳ chỉnh thông báo riêng thay vì áp dụng chung một cấu hình cho tất cả'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Cải thiện duy trì kết nối Facebook ổn định hơn - giảm tình trạng mất kết nối và tự động phục hồi tốt hơn'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa lỗi kết nối đến một số model AI Free ở 9Router không hoạt động'),
          tr('Sửa lỗi workflow Zalo node chuyển tiếp không chuyển tiếp được tin nhắn & hình ảnh'),
          tr('Sửa lỗi đã xoá tài khoản trong Cài đặt nhưng vẫn còn kết nối ngầm'),
          tr('Sửa lỗi kết nối Sapo và cải thiện một số lỗi API tích hợp'),
        ],
      },
    ],
  },
  {
    version: '26.6.1',
    date: '06/2026',
    type: 'hotfix',
    changes: [
      {
        category: 'fixed',
        items: [
          tr('Sửa lỗi production build không đóng gói được E2EE bridge binary'),
          tr('Script production giờ tự động build bridge trước khi đóng gói'),
        ],
      },
    ],
  },
  {
    version: '26.6.0',
    date: '06/2026',
    type: 'major',
    highlights: [
      tr('🤖 Hỗ trợ kênh chat Facebook Messenger (repo fbchat-v2) - đọc/gửi tin nhắn kể cả mã hoá đầu cuối'),
      tr('⚡ Workflow mở rộng - hỗ trợ triggers và actions mới cho Facebook'),
      tr('📊 CRM Quét dữ liệu Facebook - tìm kiếm nhóm, fanpage, bài viết theo từ khoá, quét bình luận, thành viên nhóm, thống kê & xuất Excel'),
      tr('🤖 Trợ lý AI tích hợp thêm 9Router - dịch vụ proxy API AI cho phép bạn gọi các model giá rẻ hoặc miễn phí.'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Facebook E2EE Bridge - binary Go (fbchat-bridge-e2ee.exe) xử lý mã hoá đầu cuối, build tự động qua predev'),
          tr('Facebook E2EE: đọc & gửi tin nhắn, media, sticker, reactions trong hội thoại mã hoá'),
          tr('Facebook: đăng nhập bằng cookie (bỏ beta), hướng dẫn lấy cookie + cảnh báo hết hạn'),
          tr('Facebook: block/unblock user, đổi theme, tạo note, làm mới thông tin user từ HTML (tên + avatar)'),
          tr('Facebook: upload attachment dùng manual multipart body (sửa lỗi 0KB), tải hội thoại cũ'),
          'Facebook: FBUserProfilePopup, FBVideoThumb, AccountAssignmentPopup',
          tr('CRM Quét dữ liệu Facebook: tìm kiếm nhóm/fanpage/bài viết theo từ khoá, quét thành viên nhóm, bình luận bài viết'),
          tr('CRM Scan: auto-pagination với mục tiêu số lượng, batch scan nhiều ID cùng lúc, thread pool'),
          tr('CRM Scan: tab-based sessions - tạo nhiều tab quét, lưu cấu hình & kết quả, xem lịch sử, xuất Excel'),
          tr('CRM Scan: bộ lọc nâng cao - public groups, recent posts, lọc theo năm, từ khoá bình luận, phát hiện SĐT'),
          tr('CRM Scan: thống kê tổng quan - biểu đồ tròn tỷ lệ thành công, thanh so sánh, top tab nhiều dữ liệu, thống kê theo loại quét'),
          tr('CRM Scan: giao diện Chrome-style tabs, tối đa 5 tab hiển thị + overflow menu, đổi tên, lưu trữ, xoá tab'),
          tr('Workflow: Facebook triggers (message, friend request, group, reaction,...) & actions mới'),
          tr('Workflow: TemplateVarPopup - chọn biến động từ danh sách template variables'),
          tr('Workflow: mở rộng workflow templates và workflow config'),
          tr('Hệ thống models module mới - account, ai, contact, crm, employee, facebook, integration, message, proxy, workflow'),
          tr('Integration: Sửa lại giao diện và logic tích hợp AI platforms, thêm 9Router'),
          tr('channelConfig & channelIpc - cấu hình theo từng nền tảng (Zalo, Facebook, Telegram)'),
          tr('useChannelCapability hook - kiểm tra tính năng theo channel'),
          'Trang Donate trong IntroductionSettings',
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Workflow Engine mở rộng - xử lý Facebook events, friend request, reaction, poll, group events'),
          tr('NodeConfigPanel - cấu hình node Facebook, template variables, HTML editor, contact picker'),
          tr('CRM Queue: daily_start_time tách riêng khỏi daily_send_limit, áp dụng cho mọi chiến dịch'),
          tr('CRM CampaignCreateModal: UI daily start time luôn hiển thị, logic cải tiến'),
          tr('CRM CampaignDetail & TargetSelector: dedup phone+UID, tránh trùng SĐT/UID khi import'),
          tr('IntegrationPage thiết kế lại - section AI platforms, saved integrations cải tiến'),
          tr('AIAssistantService cập nhật - hỗ trợ nhiều platform AI'),
          tr('IntroductionSettings: tách tích hợp thành POS/thanh toán/vận chuyển/AI, thêm Donate'),
          tr('ChatHeader: làm mới avatar Facebook từ CDN, reload thông tin user từ HTML'),
          tr('MessageInput: hỗ trợ Facebook, cập nhật UI'),
          tr('ChatWindow: hỗ trợ Facebook E2EE, cập nhật giao diện'),
          tr('GroupInfoPanel: xử lý Facebook group'),
          tr('TopBar: cập nhật giao diện, hỗ trợ Facebook'),
          tr('EmployeeService: cập nhật đồng bộ cho Facebook'),
          tr('HttpRelayService & HttpClientService: hỗ trợ relay Facebook events'),
          tr('appStore: thêm trạng thái cho Facebook'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Facebook attachment upload lỗi 0KB do form-data không tương thích - dùng manual multipart body'),
          tr('CRM: sửa lỗi phone resolve treo vô hạn (thêm timeout 15s)'),
        ],
      },
    ],
  },
  {
    version: '26.4.8',
    date: '06/2026',
    type: 'minor',
    highlights: [
      tr('📡 Nâng cấp kết nối Boss ↔ Nhân viên - ổn định hơn, tự khôi phục khi mất kết nối, đồng bộ realtime'),
      tr('🔧 Sửa lỗi workflow chấp nhận & từ chối kết bạn không hoạt động đúng'),
    ],
    changes: [
      {
        category: 'improved',
        items: [
          tr('Kết nối Boss ↔ Nhân viên ổn định hơn: tự động phát hiện mất kết nối ngầm và khôi phục, giảm tình trạng nhân viên bị "mất liên lạc" mà không biết'),
          tr('Fallback qua LAN: khi WAN/tunnel gặp sự cố, nhân viên vẫn nhận dữ liệu qua mạng nội bộ nếu cùng mạng'),
          tr('Đồng bộ realtime nhãn, ghim tin, tin nhắn nhanh, chiến dịch CRM và ghi chú liên hệ giữa máy boss và nhân viên'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa lỗi workflow không thực thi đúng khi trigger là "Lời mời kết bạn" - chấp nhận và từ chối kết bạn giờ hoạt động bình thường'),
          tr('Sửa lỗi tin nhắn ghim không đồng bộ giữa boss và nhân viên khi ghim/bỏ ghim')
        ],
      },
    ],
  },
  {
    version: '26.4.7',
    date: '06/2026',
    type: 'minor',
    highlights: [
      tr('🔗 Chiến dịch CRM: thêm mới chọn đối tượng theo UID trực tiếp'),
      tr('🔄 Tải lại biệt danh (alias) - nút reload trên header và tự động tìm alias mỗi ngày'),
      tr('📊 Log chiến dịch chi tiết hơn - lưu response và lỗi từng block'),
      tr('📡 Nâng cấp kết nối SSE - exponential backoff, tự reconnect khi mất kết nối'),
      tr('📖 Hướng dẫn sử dụng & báo lỗi mới - truy cập nhanh từ TopBar'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Chiến dịch CRM: thêm mode chọn đối tượng theo UID - nhập danh sách UID trực tiếp, tra cứu tên khi gửi'),
          tr('Tải lại biệt danh: nút reload alias trên ChatHeader và ConversationInfo panel cho hội thoại 1-1 trên Zalo'),
          tr('Tự động refresh alias nền mỗi 24 giờ khi mở hội thoại - giữ biệt danh luôn cập nhật'),
          tr('Auto-fetch thông tin liên hệ khi mở hội thoại chỉ có UID (chưa có tên/avatar) - tự động lấy từ API'),
          tr('Tự động tải lại dữ liệu (contacts, flags) sau khi đồng bộ full/delta từ workspace khác'),
          tr('Dashboard: thêm tooltip giải thích cho nút Gộp tài khoản, Thêm workspace và Hỗ trợ khi rê chuột'),
          tr('TopBar: thêm nút truy cập nhanh Hướng dẫn sử dụng và Báo lỗi'),
          tr('Trang Hướng dẫn báo lỗi mới (Cài đặt → Giới thiệu → Hướng dẫn báo lỗi) - quy trình 5 bước với ví dụ mẫu'),
          tr('Health check tự động cho workspace từ xa - kiểm tra và reconnect mỗi 60 giây'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Nâng cấp kết nối SSE: exponential backoff (3s → 30s cap), tự reconnect khi heartbeat fail 2 lần liên tiếp'),
          tr('Log chiến dịch CRM: lưu chi tiết API response và error message từng block vào send history'),
          tr('CSV export: SĐT và UID không bị Excel chuyển thành scientific notation (ép dạng text ="...")'),
          tr('Lọc danh sách @mention - ẩn thành viên không có tên hiển thị khỏi gợi ý nhắc đến'),
          tr('Chế độ nhân viên ổn định hơn: không tự kết nối Zalo ở workspace remote, boss sở hữu toàn bộ kết nối'),
          tr('Điều hướng Settings: sửa thứ tự dispatch sự kiện để tab và subtab mở đúng'),
          tr('Thanh nhãn local: nút đóng (X) và bố cục gọn hơn, mũi tên expand/collapse chuyển sang bên phải'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa click vào ảnh trong nhóm (SingleImageInGroup) không mở được trình xem ảnh'),
          tr('Sửa lỗi điều hướng từ Dashboard/WorkspaceSwitcher sang Settings tab sai (dispatch chưa đúng thứ tự)'),
        ],
      },
    ],
  },
  {
    version: '26.4.6',
    date: '06/2026',
    type: 'minor',
    highlights: [
      tr('📊 Giới hạn gửi chiến dịch theo ngày - tự động dừng khi đạt giới hạn, hẹn giờ chạy tiếp ngày sau'),
      tr('🔧 Sửa lỗi chiến dịch gửi ảnh không thành công'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Giới hạn số liên hệ gửi/ngày cho chiến dịch CRM - cài đặt số lượng tối đa và giờ bắt đầu chạy, tự động dừng khi đạt giới hạn và tiếp tục vào ngày mới. Nếu giờ đã qua hôm nay, chiến dịch chạy ngay.'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa lỗi chiến dịch CRM có nội dung ảnh (ảnh + text hoặc chỉ ảnh) không gửi được ảnh'),
        ],
      },
    ],
  },
  {
    version: '26.4.5',
    date: '06/2026',
    type: 'minor',
    highlights: [
      tr('🔒 khoá màn hình - bảo vệ ứng dụng bằng mật khẩu, sinh trắc học và recovery key'),
      tr('☑️ Chọn nhiều tin nhắn - chọn và chuyển tiếp/sao chép nhiều tin cùng lúc'),
      tr('🖼️ Tự động sửa ảnh lỗi - ảnh hỏng được tải lại ngầm, không cần thao tác'),
      tr('📞 CRM nhập SĐT nhanh hơn - không cần chờ tra cứu, tự động xử lý khi gửi'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Khoá màn hình: đặt mật khẩu bảo vệ ứng dụng, phím tắt Ctrl+Shift+L để khoá nhanh, nút khoá trên thanh tiêu đề'),
          tr('Chọn nhiều tin nhắn: nhấn chuột phải → "Chọn tin nhắn" để chọn nhiều tin, sau đó sao chép hoặc chuyển tiếp hàng loạt'),
          tr('Chuyển tiếp nhiều tin cùng lúc: chọn nhiều tin nhắn và nhiều người nhận, gửi lần lượt tự động'),
          tr('Tự động phát hiện và sửa ảnh bị lỗi (ảnh trắng, 0 byte, nội dung HTML) khi mở cuộc trò chuyện'),
          tr('Hiển thị thông báo khi ẩn ứng dụng xuống tray - cho biết app vẫn chạy ngầm và nhận tin nhắn'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Chiến dịch CRM: nhập số điện thoại nhanh hơn - không cần chờ tra cứu Zalo, tự động tìm người dùng khi gửi chiến dịch'),
          tr('Chiến dịch CRM: gửi nhiều nội dung báo lỗi chính xác hơn - biết block nào gửi thành công, block nào thất bại'),
          tr('Cài đặt bảo mật: Cài mật khẩu, Recovery Key, Tắt khoá'),
          tr('Khi lưu ảnh về máy mà file bị lỗi, tự động tải lại từ url gốc để đảm bảo file lưu ra không bị hỏng'),
          tr('Nhấp vào thông báo desktop mở đúng cuộc trò chuyện ổn định hơn'),
          tr('Ngữ cảnh AI: tăng giới hạn lên 1000 tin nhắn thay vì 100'),
          tr('Workflow: hỗ trợ biến thời gian (HH:MM) trong điều kiện so sánh lớn hơn / nhỏ hơn'),
          tr('Workflow: import/template tự động cập nhật liên kết giữa các node'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa lỗi ảnh hiển thị trắng hoặc xoay mãi khi zoom do file ảnh bị hỏng'),
          tr('Sửa lỗi lưu ảnh về máy (Save As) không khắc phục được file đã lỗi'),
          tr('Sửa lỗi nhấp thông báo tin nhắn đôi khi không mở được cuộc trò chuyện'),
          tr('Sửa lỗi biến workflow không đúng khi dùng node AI trợ lý'),
          tr('Sửa lỗi Cloudflare Tunnel và ffmpeg không hoạt động trên bản cài đặt (asar)'),
        ],
      },
    ],
  },
  {
    version: '26.4.4',
    date: '06/2026',
    type: 'minor',
    highlights: [
      tr('💬 Nâng cấp chuyển tiếp tin nhắn - hỗ trợ mọi loại, thêm soạn text kèm'),
      tr('📊 Chiến dịch CRM thông minh hơn - auto load thông tin từ tệp số điện thoại'),
      tr('🤖 Bổ sung Gemini 3.5 & DeepSeek V4, AI template trực quan hơn'),
    ],
    changes: [
      {
        category: 'improved',
        items: [
          tr('Chuyển tiếp tin nhắn: hỗ trợ toàn bộ loại tin nhắn (text, ảnh, file, video) thay vì chỉ text như trước, thêm ô soạn text kèm khi chuyển tiếp'),
          tr('Chiến dịch CRM: tự động tra cứu và load thông tin khách hàng khi chọn tệp số điện thoại'),
          tr('Log lịch sử gửi tin CRM: bổ sung cột số điện thoại bên cạnh tên khách hàng'),
          tr('Thẻ AI trả lời: thiết kế lại giao diện cài đặt trực quan, dễ thao tác hơn'),
          tr('Cập nhật danh sách model AI: thêm Gemini 3.5 Flash và DeepSeek V4'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa lỗi chuyển tiếp tin nhắn không hoạt động với file, ảnh, video'),
          tr('Sửa lỗi không duyệt được thành viên nhóm Zalo'),
          tr('Sửa lỗi copy ảnh vào clipboard không hoạt động với ảnh remote'),
        ],
      },
    ],
  },
  {
    version: '26.4.3',
    date: '05/2026',
    type: 'minor',
    highlights: [
      tr('🌐 Kết nối nhân viên qua WAN - boss và nhân viên giờ có thể làm việc từ bất kỳ đâu, không chỉ cùng mạng LAN'),
      tr('🔒 Nâng cấp quản lý Proxy - chọn proxy riêng cho từng tài khoản trước khi đăng nhập'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Hỗ trợ kết nối nhân viên qua WAN: Boss bật Cloudflare Tunnel - app tự tạo URL công khai an toàn, nhân viên nhập URL đó để kết nối từ xa mà không cần cùng mạng nội bộ'),
          tr('Thêm nút "Bật Tunnel WAN" trong Cài đặt → Nhân viên → Relay Server - một click để tạo địa chỉ truy cập từ xa'),
          tr('Thêm màn hình cài đặt Proxy trước khi đăng nhập tài khoản Zalo - hỗ trợ HTTP, HTTPS và SOCKS5'),
          tr('Mỗi tài khoản Zalo có thể gán proxy độc lập - không ảnh hưởng đến các tài khoản khác trong cùng app, một proxy có thể gắn nhiều tài khoản.'),
        ],
      },
    ],
  },
  {
    version: '26.4.2',
    date: '05/2026',
    type: 'patch',
    highlights: [
      tr('👥 Nâng cấp CRM: rời nhiều nhóm cùng lúc và tham gia nhóm từ link mời'),
      tr('🐛 Sửa lỗi quét thành viên nhóm và thống kê tin nhắn theo giờ'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Thêm hành động rời nhiều nhóm hàng loạt trong tab Liên hệ CRM'),
          tr('Thêm nút tham gia nhóm trực tiếp từ kết quả quét link nhóm'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa lỗi phân trang khi quét thành viên từ link nhóm - giờ quét đủ toàn bộ thành viên thay vì chỉ dừng ở 100'),
          tr('Sửa lỗi biểu đồ Tin nhắn theo giờ trong Báo cáo không hiển thị số liệu'),
        ],
      },
    ],
  },
  {
    version: '26.4.1',
    date: '05/2026',
    type: 'patch',
    highlights: [
      tr('🚀 Chiến dịch gửi tin hàng loạt nâng cấp: hỗ trợ soạn ảnh, gửi nhiều tin trong một lần và random nội dung'),
      tr('🐛 Sửa một số lỗi liên quan đến chat và xem ảnh'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Chiến dịch gửi tin hàng loạt hỗ trợ soạn thêm tin nhắn kèm ảnh'),
          tr('Gửi nhiều tin nhắn trong một lượt chiến dịch'),
          tr('Tính năng random nội dung giúp tin nhắn tự nhiên hơn, giảm trùng lặp'),
        ],
      },
      {
        category: 'fixed',
        items: [
          tr('Sửa lỗi thanh gợi ý sticker khi chat - cuộn chuột trên thanh sticker giờ trượt ngang tự nhiên'),
          tr('Sửa lỗi hiển thị ảnh trong tin nhắn - giảm hiện tượng giật/nháy khi tải ảnh'),
          tr('Sửa lỗi trình xem ảnh - không còn nháy khi mở, kéo ảnh để zoom không còn tự đóng hộp thoại'),
        ],
      },
    ],
  },
  {
    version: '26.4.0',
    date: '04/2026',
    type: 'major',
    highlights: [
      tr('🚀 Ra mắt Zago Care - nền tảng desktop vận hành bán hàng và chăm sóc khách hàng trên Zalo trong một ứng dụng duy nhất'),
      tr('👤 Quản lý đa tài khoản Zalo, gộp nhiều tài khoản vào một hộp thư tập trung để xử lý hội thoại nhanh hơn'),
      tr('👥 Tích hợp CRM, Campaign, Workflow, AI, Báo cáo và Tích hợp ngoài để vận hành khép kín ngay trên desktop'),
      tr('🗂️ Bổ sung ERP nội bộ, quản lý nhân viên & workspace để boss và team phối hợp ngay trong cùng hệ thống'),
      tr('🔒 Kiến trúc lưu dữ liệu cục bộ, đăng nhập bằng QR, ưu tiên bảo mật và quyền kiểm soát dữ liệu cho người dùng'),
    ],
    changes: [
      {
        category: 'new',
        items: [
          tr('Ra mắt Dashboard quản lý tài khoản: theo dõi trạng thái online/offline, listener, reconnect nhanh, tìm kiếm và sắp xếp tài khoản ngay trên màn hình chính'),
          tr('Hỗ trợ đăng nhập và quản lý nhiều tài khoản Zalo bằng QR Code trong cùng một app, lưu phiên cục bộ an toàn và chuyển đổi tài khoản tức thì'),
          tr('Thêm chế độ Gộp tài khoản để xem và xử lý hội thoại từ nhiều Zalo trong một inbox hợp nhất, kèm bộ lọc, tìm kiếm và nhận diện tài khoản sở hữu từng hội thoại'),
          tr('Ra mắt hộp thư tập trung với bộ lọc Tất cả / Chưa đọc / Chưa trả lời / Khác / Theo nhãn, hỗ trợ tìm kiếm theo tên, biệt danh và số điện thoại'),
          tr('Trang chat hỗ trợ đầy đủ thao tác quan trọng: định dạng văn bản, emoji, sticker, gửi ảnh/video/file, reply, tag thành viên, tạo poll, ghi chú nhóm, nhắc nhở và gửi danh thiếp'),
          tr('Thêm Quick Messages không giới hạn để lưu mẫu tin nhắn, gọi nhanh bằng từ khóa và dùng được cho các tình huống tư vấn lặp lại hàng ngày'),
          tr('Hỗ trợ ghim không giới hạn tin nhắn trong hội thoại, Group Board tổng hợp ghim / ghi chú / bình chọn và panel quản lý media, video, file đính kèm'),
          tr('Ra mắt CRM đồng bộ bạn bè Zalo, thành viên nhóm, hồ sơ liên hệ, số điện thoại, giới tính, ngày sinh, nhãn và ghi chú nội bộ trong cùng một nơi'),
          tr('Cho phép quản lý nhãn Zalo hai chiều: tạo, đổi tên, xóa, gán/gỡ nhãn, lọc theo nhiều nhãn và dùng nhãn làm điều kiện cho workflow'),
          tr('Bổ sung quét thành viên nhóm nâng cao, quét nhóm lớn / nhóm ẩn / nhóm chưa tham gia từ link mời để phục vụ CRM và chiến dịch'),
          tr('Ra mắt Campaign gửi tin hàng loạt với nhiều loại hành động như gửi tin, kết bạn, mời vào nhóm, chạy hỗn hợp; có delay, tiến độ realtime, tạm dừng/tiếp tục và log chi tiết'),
          tr('Ra mắt Workflow Engine kéo-thả không cần code với mô hình Trigger → Node → Action, hỗ trợ chạy nền 24/7 và xem lịch sử chạy để debug'),
          tr('Workflow hỗ trợ nhiều trigger và action quan trọng: tin nhắn mới, lời mời kết bạn, sự kiện nhóm, react, cron, gửi tin, gửi ảnh/file, tìm user, lấy profile, quản lý nhóm, mute, forward, recall, poll và đọc lịch sử chat'),
          tr('Tích hợp node Logic, Google Sheets, AI, Telegram, Discord, Email, Notion và HTTP Request để tự động hóa quy trình bán hàng, chăm sóc khách hàng và vận hành nội bộ'),
          tr('Ra mắt hub Tích hợp với POS, vận chuyển và AI: hỗ trợ KiotViet, Haravan, Sapo, Nhanh.vn, Pancake POS, GHN, GHTK và các trợ lý AI dùng ngay trong chat hoặc workflow'),
          tr('Bổ sung Báo cáo & Phân tích với nhiều tab: Tổng quan, Tin nhắn, Liên hệ, Nhãn, Chiến dịch, Workflow, AI và Nhân viên để theo dõi hiệu suất vận hành theo thời gian thực'),
          tr('Ra mắt ERP nội bộ gồm Task, Calendar, Notes và phân quyền ERP để quản lý giao việc, lịch, tài liệu nội bộ và phối hợp vận hành ngay trong Zago Care'),
          tr('Ra mắt mô hình Workspace boss ↔ nhân viên với Relay Server, phân quyền module chi tiết, cấp tài khoản nhân viên và theo dõi báo cáo hiệu suất từng người'),
        ],
      },
      {
        category: 'improved',
        items: [
          tr('Tập trung toàn bộ chat, CRM, workflow, AI, báo cáo và ERP trong một desktop app duy nhất để giảm việc chuyển đổi qua nhiều công cụ khác nhau'),
          tr('Tối ưu quy trình xử lý hội thoại đa tài khoản bằng sidebar chuyển nhanh, bộ lọc tập trung và cơ chế tự chuyển sang đúng tài khoản khi mở từng hội thoại'),
          tr('Tăng khả năng chăm sóc khách hàng bằng bộ lọc CRM theo loại liên hệ, nhãn, giới tính, ngày sinh, tương tác cuối và trạng thái chiến dịch'),
          tr('Nâng cao khả năng phối hợp đội nhóm với mô hình boss quản trị tập trung, nhân viên thao tác trên máy riêng nhưng dữ liệu vẫn đồng bộ về workspace chính'),
          tr('Tạo nền tảng mở rộng cho bán hàng đa kênh và tự động hóa dài hạn nhờ hệ thống tích hợp, workflow và báo cáo có thể kết hợp linh hoạt theo từng mô hình kinh doanh'),
        ],
      },
      {
        category: 'security',
        items: [
          tr('Áp dụng kiến trúc dữ liệu lưu cục bộ trên máy người dùng: tin nhắn, danh bạ, CRM, cài đặt và media không đi qua server trung gian của hệ thống'),
          tr('Đăng nhập bằng QR Code, không yêu cầu lưu mật khẩu Zalo; phiên đăng nhập và credential tích hợp được lưu theo cơ chế bảo mật trên máy'),
          tr('Cho phép đổi thư mục lưu trữ dữ liệu, sao chép dữ liệu tự động khi migrate và chủ động sao lưu để kiểm soát an toàn dữ liệu lâu dài'),
        ],
      },
    ],
  },
];

// ─── Helpers ──────────────────────────────────────────────────────────────────
const TYPE_STYLES: Record<VersionEntry['type'], { label: string; cls: string }> = {
  major:  { label: tr('Bản lớn'),  cls: 'bg-primary/10 text-primary' },
  minor:  { label: tr('Cập nhật'), cls: 'bg-muted text-foreground' },
  patch:  { label: tr('Sửa nhỏ'),  cls: 'bg-muted text-muted-foreground' },
  hotfix: { label: tr('Sửa gấp'),  cls: 'bg-destructive/10 text-destructive' },
};

const CATEGORY_STYLES: Record<string, { icon: React.ReactNode; label: string; cls: string }> = {
  new:      { icon: <SparklesIcon className="w-4 h-4" />, label: tr('Tính năng mới'),   cls: 'text-success' },
  improved: { icon: <LightningIcon className="w-4 h-4" />, label: tr('Cải thiện'),        cls: 'text-primary' },
  fixed:    { icon: <BugIcon className="w-4 h-4" />, label: tr('Sửa lỗi'),          cls: 'text-warning' },
  removed:  { icon: <TrashIcon className="w-4 h-4" />, label: tr('Đã xóa'),           cls: 'text-destructive' },
  security: { icon: <LockIcon className="w-4 h-4" />, label: tr('Bảo mật'),          cls: 'text-info' },
};

// ─── Main component ───────────────────────────────────────────────────────────
export default function ChangelogSettings() {
  const updateStatus = useUpdateStore(s => s.status);
  const openUpdatePopup = useUpdateStore(s => s.openUpdatePopup);
  const [expandedVersions, setExpandedVersions] = useState<Set<string>>(
    new Set([CHANGELOG[0]?.version]) // expand latest by default
  );
  const [updateSource, setUpdateSource] = useState<UpdateSourceMode>('auto');
  const [activeRepo, setActiveRepo] = useState<string>('GoTekIT/zago-care');
  const [lastCheckedAt, setLastCheckedAt] = useState<number | null>(null);
  const [intervalMinutes, setIntervalMinutes] = useState<number>(15);

  useEffect(() => {
    let alive = true;
    ipc.update?.getConfig?.().then((cfg) => {
      if (!alive || !cfg) return;
      setUpdateSource(cfg.source);
      setActiveRepo(cfg.activeRepo);
      setLastCheckedAt(cfg.lastCheckedAt);
      setIntervalMinutes(cfg.intervalMinutes || 15);
    }).catch(() => {});

    const offChecked = ipc.on?.('update:checked', (info: any) => {
      if (!alive || !info) return;
      if (info.source) setUpdateSource(info.source);
      if (info.activeRepo) setActiveRepo(info.activeRepo);
      if (info.checkedAt) setLastCheckedAt(info.checkedAt);
    });
    return () => {
      alive = false;
      offChecked?.();
    };
  }, []);

  const handleCheckUpdate = () => {
    if (updateStatus === 'available' || updateStatus === 'downloading' || updateStatus === 'downloaded') {
      openUpdatePopup();
      return;
    }
    ipc.update?.check();
  };

  const handleSourceChange = async (next: UpdateSourceMode) => {
    setUpdateSource(next);
    try {
      const res = await ipc.update?.setSource?.(next);
      if (res?.activeRepo) setActiveRepo(res.activeRepo);
    } catch {}
  };

  const toggle = (version: string) => {
    setExpandedVersions(prev => {
      const next = new Set(prev);
      if (next.has(version)) next.delete(version);
      else next.add(version);
      return next;
    });
  };

  const expandAll = () => setExpandedVersions(new Set(CHANGELOG.map(v => v.version)));
  const collapseAll = () => setExpandedVersions(new Set());

  return (
    <SettingsPage
      title={tr('Log phiên bản')}
      description={tr('Phiên bản hiện tại: v{{version}} · {{date}}', { version: CHANGELOG[0]?.version, date: CHANGELOG[0]?.date })}
      width="wide"
      actions={(
        <>
          <Button variant="secondary" size="sm" onClick={handleCheckUpdate}>
            {updateStatus === 'downloaded'
              ? tr('🚀 Cài đặt bản mới ngay')
              : updateStatus === 'downloading'
                ? tr('Đang tải bản mới...')
                : updateStatus === 'available'
                  ? tr('✨ Cập nhật bản mới ngay')
                  : updateStatus === 'not-available'
                    ? tr('✅ Đã ở bản mới nhất')
                    : tr('🔄 Kiểm tra phiên bản mới')}
          </Button>
          <Button variant="ghost" size="sm" onClick={expandAll}>{tr('Mở rộng tất cả')}</Button>
          <Button variant="ghost" size="sm" onClick={collapseAll}>{tr('Thu gọn')}</Button>
        </>
      )}
    >
      <div className="space-y-3">
        {/* Realtime dual-repo update channel selector */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/25 bg-primary/5 px-4 py-3 text-xs">
          <div className="space-y-0.5">
            <p className="font-semibold text-foreground">
              {tr('Cập nhật tự động Realtime (mỗi {{v1}} phút)', { v1: intervalMinutes })}
            </p>
            <p className="text-[11px] text-muted-foreground">
              {tr('Nguồn đang hoạt động:')} <code className="font-mono text-primary">{activeRepo}</code>
              {lastCheckedAt ? ` · ${tr('Kiểm tra lúc')} ${new Date(lastCheckedAt).toLocaleTimeString('vi-VN')}` : ''}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <label className="text-[11px] text-muted-foreground">{tr('Kênh cập nhật:')}</label>
            <select
              value={updateSource}
              onChange={(e) => handleSourceChange(e.target.value as UpdateSourceMode)}
              className="rounded-lg border border-input bg-card px-2.5 py-1.5 text-xs text-foreground focus:outline-none focus:border-primary"
            >
              <option value="auto">{tr('Tự động (GoTekIT + GoMediaIT)')}</option>
              <option value="gotekit">GoTekIT / zago-care</option>
              <option value="gomediait">gomediait / zago-full-app</option>
            </select>
          </div>
        </div>

        {CHANGELOG.map((entry, idx) => {
          const isExpanded = expandedVersions.has(entry.version);
          const typeStyle = TYPE_STYLES[entry.type];
          const isLatest = idx === 0;

          return (
            <div key={entry.version}
              className={`overflow-hidden rounded-xl border bg-card transition-colors ${isLatest ? 'border-primary/40' : 'border-border/60'}`}>
              {/* Header */}
              <button
                type="button"
                aria-expanded={isExpanded}
                className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/60"
                onClick={() => toggle(entry.version)}
              >
                <span className="flex-1 text-sm font-semibold text-foreground">
                  v{entry.version}
                  {isLatest && (
                    <span className="ml-2 rounded-full bg-success/10 px-1.5 py-0.5 align-middle text-[11px] font-medium text-success">
                      {tr('Mới nhất')}
                    </span>
                  )}
                </span>
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${typeStyle.cls}`}>{typeStyle.label}</span>
                <span className="w-16 text-right text-xs text-muted-foreground">{entry.date}</span>
                <ChevronDownIcon className={`h-4 w-4 flex-shrink-0 text-muted-foreground transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
              </button>

              {/* Body */}
              {isExpanded && (
                <div className="space-y-4 border-t border-border/60 px-4 pb-4 pt-3">
                  {/* Highlights */}
                  {entry.highlights && entry.highlights.length > 0 && (
                    <div className="space-y-1.5 rounded-lg bg-muted px-3 py-2.5">
                      {entry.highlights.map((h, i) => (
                        <p key={i} className="text-sm font-medium text-foreground">{h}</p>
                      ))}
                    </div>
                  )}

                  {/* Change categories */}
                  {entry.changes.map((group, gi) => {
                    const style = CATEGORY_STYLES[group.category];
                    return (
                      <div key={gi} className="space-y-1.5">
                        <p className={`flex items-center gap-1.5 text-xs font-semibold ${style.cls}`}>
                          <span>{style.icon}</span>
                          {style.label}
                        </p>
                        <ul className="list-disc space-y-1 pl-5 text-[13px] leading-relaxed text-muted-foreground marker:text-subtle-foreground">
                          {group.items.map((item, ii) => (
                            <li key={ii}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </SettingsPage>
  );
}
