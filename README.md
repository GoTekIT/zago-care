# Zago Care v2.0.0 — Go Media Vietnam

Phần mềm desktop quản lý **Zalo, Facebook Messenger (E2EE), Telegram & Telegram Bot** đa tài khoản tích hợp **CRM, ERP, POS, Workflow tự động, Plugin/API và Trợ lý AI**, phát triển và vận hành bởi **Go Media Vietnam**.

- 🌐 Trang sản phẩm: [https://zagocare.gonetwork.vn](https://zagocare.gonetwork.vn)
- 🏢 Website công ty: [https://gonetwork.vn](https://gonetwork.vn)
- 📩 Hỗ trợ & Liên hệ: [https://gonetwork.vn/lien-he/](https://gonetwork.vn/lien-he/) · `info@gonetwork.vn`
- 📦 Tải bản cài đặt mới nhất: [GoTekIT/zago-care Releases](https://github.com/GoTekIT/zago-care/releases) · [gomediait/zago-full-app Releases](https://github.com/gomediait/zago-full-app/releases)

## Tải cài đặt (v2.0.0)

| Hệ điều hành | Kiến trúc | Bộ cài đặt |
| --- | --- | --- |
| **Windows 10 / 11** | 64-bit (`x64`) | `Zago-Care-Setup-2.0.0.exe` |
| **macOS Apple Silicon** | Chip M1 / M2 / M3 / M4+ (`arm64`) | `Zago-Care-2.0.0-arm64.dmg` |
| **macOS Intel** | Chip Intel (`x64`) | `Zago-Care-2.0.0-x64.dmg` |

## Tính năng nổi bật trên v2.0.0

- **Đa kênh hợp nhất**: Zalo (cá nhân / Business), Facebook Messenger (bao gồm chat mã hóa đầu cuối E2EE), Telegram cá nhân & Telegram Bot trong một hộp thư tập trung.
- **Form hỗ trợ & báo lỗi tự động qua Lark Bot**: Nhân sự điền mô tả / mã lỗi ngay trong app (Dashboard, menu `⋯` trên TopBar hoặc Cài đặt → Hướng dẫn báo lỗi); ứng dụng tự thu thập hệ điều hành, chip Intel/M+, CPU, RAM, phiên bản app và 25 dòng nhật ký lỗi gần nhất (đã che token/mật khẩu) rồi gửi thẳng về Lark Bot kỹ thuật kèm mã Ticket `ZAGO-YYYYMMDD-XXXX`.
- **Cập nhật Realtime đa nguồn (không xung đột)**: Tự động kiểm tra bản mới mỗi 15 phút, hỗ trợ chế độ **Tự động** hoặc chọn thủ công giữa **`GoTekIT/zago-care`** và **`gomediait/zago-full-app`** trong *Cài đặt → Log phiên bản*, tự nhận diện đúng bản cài macOS Intel (`x64`) vs Apple Silicon (`arm64`) và Windows (`x64`).
- **Tự động đồng bộ upstream `babyvibe/deplao-builder`**: Chạy `npm run sync:upstream` hoặc workflow **Sync Upstream Deplao** trên GitHub Actions để cập nhật tính năng mới từ upstream mà vẫn bảo toàn 100% bộ nhận diện Zago Care / Go Media Vietnam và các tính năng tối ưu riêng.
- **Workflow & AI Handoff**: Bảo toàn node `zalo.getThreadLabels` (bàn giao nhân viên theo thẻ `khong can AI`) và `zalo.getMessageHistory` (theo dõi tương tác nhân viên 15 phút).
- **Dữ liệu cục bộ an toàn & nâng cấp liền mạch**: Sử dụng `Zago Care-tool.db` và `Zago Care-config.json`, giữ nguyên toàn bộ dữ liệu từ v1.1.0 và không xung đột ứng dụng khác trên máy.
