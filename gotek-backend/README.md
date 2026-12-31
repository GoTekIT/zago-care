# API GoTek cho Zago Care

Zago Care đọc nhóm qua `POST https://gotek.asia/wp-json/zago/v1/groups/members`. WordPress chuyển yêu cầu đến dịch vụ Node của GoTek. Kho nhóm chia sẻ dùng `/wp-json/zago/v1/shared-groups/list` và `/wp-json/zago/v1/shared-groups/submit`.

## Cài đặt

1. Trên máy chủ Node, đặt `server.mjs`, `zaloRoster.mjs` và `package.json` cùng thư mục rồi chạy `npm install --omit=dev`.
2. Chạy dịch vụ với Node.js 22. Dùng một cổng rảnh và đặt `DATA_DIR` trỏ vào thư mục dữ liệu của dịch vụ. Dịch vụ mặc định lắng nghe trên `127.0.0.1`. Nếu WordPress chạy trên máy khác, đặt dịch vụ sau một reverse proxy HTTPS riêng.
3. Cài `gotek-zago-api.zip` phiên bản 1.2.3 lên WordPress của `gotek.asia`. Vào **Cài đặt → GoTek Zago API** và nhập URL gốc của dịch vụ Node. Dùng HTTP trên loopback hoặc HTTPS khi khác máy.
4. Nếu đặt khoá riêng bằng biến môi trường `ZAGO_API_SECRET` của Node, cấu hình cùng giá trị cho `GOTEK_ZAGO_NODE_SCAN_KEY` trong `wp-config.php`. Giữ cấu hình này ngoài kho mã nguồn.
5. Kiểm tra `GET /wp-json/zago/v1/health` trả về `pluginVersion: 1.2.3` và `rosterApiAvailable: true`. Sau đó dùng tài khoản Zalo được cấp quyền để kiểm tra nhóm có thể xem thành viên, nhóm giới hạn quyền và nhóm trả thiếu danh sách.

API chỉ lấy danh sách của nhóm mà tài khoản đã tham gia. Với nhóm Zalo giới hạn danh sách cho quản trị viên, phiên cần có quyền quản trị. Kết quả có `complete`, `expectedCount` và `detailedMembers` để phân biệt số hồ sơ đọc được và số Zalo báo. Endpoint trả `Cache-Control: no-store` và không ghi phiên Zalo vào dữ liệu ứng dụng. Giữ cấu hình reverse proxy và nhật ký ở chế độ không ghi nội dung yêu cầu.

Ứng dụng chỉ gửi phiên lên GoTek sau khi người dùng đồng ý và máy chủ công bố API đã bật. GoTek giới hạn mỗi lượt đọc trong 32 giây. Nếu đã có lượt khác, API trả HTTP `429` và `Retry-After`. Sau khi đã gửi yêu cầu mà chưa nhận được kết quả, ứng dụng hiển thị lỗi để người dùng thử lại. Phiên Zalo trên máy được dùng khi API chưa bật.
