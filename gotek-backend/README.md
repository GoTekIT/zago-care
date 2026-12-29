# GoTek Backend API cho Zago Care (`https://gotek.asia`)

Thư mục này chứa mã nguồn backend hoàn chỉnh cho các API của **Zago Care** tại `https://gotek.asia`:
- `POST /api/tracking/page` — Thống kê máy & tài khoản đang hoạt động (tự động gửi 1 lần/ngày).
- `POST /api/scan/group` — Quét thành viên nhóm Zalo qua `zca-js` (KHÔNG lưu cookie).
- `POST /api/shared-groups/submit` & `GET /api/shared-groups/list` — Kho nhóm chia sẻ nội bộ GoTek.

## Cách 1 (Đầy đủ cả 4 API — Khuyên dùng): Chạy Node.js `server.mjs` + Reverse Proxy
1. Upload thư mục `gotek-backend/` lên VPS / hosting Node.js:
   ```bash
   cd gotek-backend
   npm install
   PORT=3100 pm2 start server.mjs --name gotek-zago-api
   ```
2. Trỏ Reverse Proxy trên LiteSpeed / Nginx của `gotek.asia`:
   - Mọi request `/api/*` → `http://127.0.0.1:3100/api/*`

## Cách 2 (Cài thẳng trên WordPress `gotek.asia` trong 1 phút — cho Tracking & Shared Groups)
1. Nén file `gotek-zago-api.php` thành `.zip` → vào **WordPress Admin → Plugins → Add New → Upload Plugin → Kích hoạt**.
2. Thêm 2 dòng rewrite vào `.htaccess` trên `gotek.asia`:
   ```apache
   RewriteRule ^api/tracking/page$ /wp-json/zago/v1/tracking/page [L,QSA,P]
   RewriteRule ^api/shared-groups/(.*)$ /wp-json/zago/v1/shared-groups/$1 [L,QSA,P]
   ```
*(Lưu ý: Trong bản Zago Care `v2.1.10+`, nếu `/api/scan/group` trên `gotek.asia` chưa bật Node.js thì app **tự động quét thành viên nhóm cục bộ bằng phiên Zalo trên máy**, không bao giờ báo lỗi 404.)*
