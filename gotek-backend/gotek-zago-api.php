<?php
/**
 * Plugin Name: GoTek Zago Care API
 * Description: Cung cấp API Tracking, Kho nhóm chia sẻ & Proxy dự phòng cho Zago Care tại https://gotek.asia (không xung đột với Node.js backend).
 * Version: 1.1.0
 * Author: GoTek Vietnam
 */

if (!defined('ABSPATH')) exit;

define('GOTEK_ZAGO_API_KEY', 'fb7457b7a39bdc9e742f08b657a8059a5e6a8fda6e32bfe0bfecf37eadf519eb');

// ── 1. Tự động đăng ký đường dẫn /api/tracking/page, /api/shared-groups/*, /api/scan/group ──
add_action('init', function () {
    add_rewrite_rule('^api/tracking/page/?$', 'index.php?rest_route=/zago/v1/tracking/page', 'top');
    add_rewrite_rule('^api/shared-groups/submit/?$', 'index.php?rest_route=/zago/v1/shared-groups/submit', 'top');
    add_rewrite_rule('^api/shared-groups/list/?$', 'index.php?rest_route=/zago/v1/shared-groups/list', 'top');
    add_rewrite_rule('^api/scan/group/?$', 'index.php?rest_route=/zago/v1/scan/group', 'top');
});

register_activation_hook(__FILE__, function () {
    flush_rewrite_rules();
});
register_deactivation_hook(__FILE__, function () {
    flush_rewrite_rules();
});

// ── 2. REST API Endpoints (Phương án 2 chạy trực tiếp trên WordPress + dự phòng Phương án 1) ──
add_action('rest_api_init', function () {
    // POST /api/tracking/page
    register_rest_route('zago/v1', '/tracking/page', [
        'methods' => 'POST',
        'permission_callback' => '__return_true',
        'callback' => function (WP_REST_Request $req) {
            $body = $req->get_json_params();
            $pages = is_array($body['pages'] ?? null) ? $body['pages'] : [];
            $store = get_option('gotek_zago_tracking_pages', []);
            if (!is_array($store)) $store = [];
            $now = current_time('mysql');
            $upserted = 0;

            foreach ($pages as $p) {
                if (empty($p['pageId'])) continue;
                $pid = sanitize_text_field($p['pageId']);
                $store[$pid] = [
                    'pageId' => $pid,
                    'machineId' => sanitize_text_field($p['machineId'] ?? ''),
                    'appVersion' => sanitize_text_field($body['appVersion'] ?? ''),
                    'os' => sanitize_text_field($body['os'] ?? ''),
                    'hostname' => sanitize_text_field($body['hostname'] ?? ''),
                    'ip' => sanitize_text_field($_SERVER['REMOTE_ADDR'] ?? ''),
                    'lastTrackedAt' => sanitize_text_field($p['lastTrackedAt'] ?? $now),
                    'updatedAt' => $now,
                ];
                $upserted++;
            }
            update_option('gotek_zago_tracking_pages', $store, false);

            // Tuỳ chọn gửi báo cáo về Lark Bot nếu đã cấu hình trong trang Cài đặt plugin
            $larkUrl = trim((string) get_option('gotek_zago_lark_webhook', ''));
            if ($larkUrl !== '' && $upserted > 0) {
                wp_remote_post($larkUrl, [
                    'timeout' => 5,
                    'blocking' => false,
                    'headers' => ['Content-Type' => 'application/json'],
                    'body' => wp_json_encode([
                        'msg_type' => 'text',
                        'content' => [
                            'text' => sprintf(
                                '[GoTek Tracking] Máy %s (%s · %s) vừa báo cáo %d tài khoản đang hoạt động.',
                                sanitize_text_field($body['hostname'] ?? 'Unknown'),
                                sanitize_text_field($body['appVersion'] ?? ''),
                                sanitize_text_field($body['os'] ?? ''),
                                $upserted
                            ),
                        ],
                    ]),
                ]);
            }

            return new WP_REST_Response([
                'success' => true,
                'message' => 'OK',
                'upserted' => $upserted,
                'totalTracked' => count($store),
            ], 200);
        },
    ]);

    // POST /api/scan/group — Nếu đã cấu hình URL Phương án 1 (Node.js server) thì chuyển tiếp mượt, không xung đột;
    // nếu chưa cấu hình thì trả về JSON sạch để Zago Care tự động quét cục bộ bằng phiên Zalo trên máy.
    register_rest_route('zago/v1', '/scan/group', [
        'methods' => 'POST',
        'permission_callback' => '__return_true',
        'callback' => function (WP_REST_Request $req) {
            if ($req->get_header('x-api-key') !== GOTEK_ZAGO_API_KEY) {
                return new WP_REST_Response(['success' => false, 'error' => 'Unauthorized'], 401);
            }
            $nodeBase = rtrim(trim((string) get_option('gotek_zago_node_fallback_url', '')), '/');
            if ($nodeBase !== '') {
                $resp = wp_remote_post($nodeBase . '/api/scan/group', [
                    'timeout' => 45,
                    'headers' => [
                        'Content-Type' => 'application/json',
                        'x-api-key' => GOTEK_ZAGO_API_KEY,
                    ],
                    'body' => $req->get_body(),
                ]);
                if (!is_wp_error($resp)) {
                    $code = wp_remote_retrieve_response_code($resp);
                    $decoded = json_decode(wp_remote_retrieve_body($resp), true);
                    if (is_array($decoded)) {
                        return new WP_REST_Response($decoded, $code ?: 200);
                    }
                }
            }
            return new WP_REST_Response([
                'success' => false,
                'code' => 'USE_LOCAL_SCAN',
                'totalMembers' => 0,
                'members' => [],
                'error' => 'Chưa cấu hình máy chủ Node.js (Phương án 1) — Zago Care sẽ tự động quét cục bộ.',
            ], 200);
        },
    ]);

    // POST /api/shared-groups/submit
    register_rest_route('zago/v1', '/shared-groups/submit', [
        'methods' => 'POST',
        'permission_callback' => '__return_true',
        'callback' => function (WP_REST_Request $req) {
            if ($req->get_header('x-api-key') !== GOTEK_ZAGO_API_KEY) {
                return new WP_REST_Response(['success' => false, 'message' => 'Unauthorized'], 401);
            }
            $b = $req->get_json_params();
            $list = get_option('gotek_zago_shared_groups', []);
            if (!is_array($list)) $list = [];
            $share_id = 'sg_' . time() . '_' . wp_generate_password(5, false);
            array_unshift($list, [
                'share_id' => $share_id,
                'group_id' => sanitize_text_field($b['group_id'] ?? ''),
                'group_name' => sanitize_text_field($b['group_name'] ?? ''),
                'group_avatar' => esc_url_raw($b['group_avatar'] ?? ''),
                'group_link' => esc_url_raw($b['group_link'] ?? ''),
                'member_count' => intval($b['member_count'] ?? 0),
                'category' => ['id' => intval($b['category_id'] ?? 99), 'name' => 'GoTek', 'icon' => '📁'],
                'note' => sanitize_textarea_field($b['note'] ?? ''),
                'submitted_by' => sanitize_text_field($b['page_id'] ?? ''),
                'approved_at' => current_time('c'),
                'status' => 'approved',
            ]);
            update_option('gotek_zago_shared_groups', $list, false);
            return new WP_REST_Response([
                'success' => true,
                'share_id' => $share_id,
                'status' => 'approved',
                'message' => 'Đã chia sẻ nhóm lên hệ thống GoTek!',
            ], 200);
        },
    ]);

    // GET /api/shared-groups/list
    register_rest_route('zago/v1', '/shared-groups/list', [
        'methods' => 'GET',
        'permission_callback' => '__return_true',
        'callback' => function (WP_REST_Request $req) {
            $list = get_option('gotek_zago_shared_groups', []);
            if (!is_array($list)) $list = [];
            $catId = $req->get_param('category_id');
            if ($catId !== null && $catId !== '') {
                $list = array_values(array_filter($list, function ($item) use ($catId) {
                    return intval($item['category']['id'] ?? 0) === intval($catId);
                }));
            }
            $page = max(1, intval($req->get_param('page') ?: 1));
            $limit = min(100, max(1, intval($req->get_param('limit') ?: 20)));
            $slice = array_slice($list, ($page - 1) * $limit, $limit);
            return new WP_REST_Response([
                'success' => true,
                'items' => $slice,
                'pagination' => ['page' => $page, 'limit' => $limit, 'total' => count($list)],
                'categories' => [],
            ], 200);
        },
    ]);
});

// ── 3. Trang quản trị trong WordPress Admin (Cài đặt → GoTek Zago API) ──
add_action('admin_menu', function () {
    add_options_page(
        'GoTek Zago Care API',
        'GoTek Zago API',
        'manage_options',
        'gotek-zago-api',
        'gotek_zago_render_admin_page'
    );
});

function gotek_zago_render_admin_page() {
    if (!current_user_can('manage_options')) return;
    if (isset($_POST['gotek_zago_save']) && check_admin_referer('gotek_zago_settings')) {
        update_option('gotek_zago_node_fallback_url', esc_url_raw(trim($_POST['node_fallback_url'] ?? '')));
        update_option('gotek_zago_lark_webhook', esc_url_raw(trim($_POST['lark_webhook'] ?? '')));
        flush_rewrite_rules();
        echo '<div class="updated"><p>Đã lưu cấu hình GoTek Zago API & làm mới đường dẫn thành công!</p></div>';
    }
    $nodeUrl = get_option('gotek_zago_node_fallback_url', '');
    $larkUrl = get_option('gotek_zago_lark_webhook', '');
    $tracked = get_option('gotek_zago_tracking_pages', []);
    if (!is_array($tracked)) $tracked = [];
    ?>
    <div class="wrap">
        <h1>GoTek Zago Care API (gotek.asia)</h1>
        <form method="post" style="max-width:760px;background:#fff;padding:16px;border:1px solid #ccd0d4;border-radius:6px;margin-bottom:20px;">
            <?php wp_nonce_field('gotek_zago_settings'); ?>
            <table class="form-table">
                <tr>
                    <th>URL Node.js dự phòng (Phương án 1)</th>
                    <td>
                        <input type="url" name="node_fallback_url" value="<?php echo esc_attr($nodeUrl); ?>" class="regular-text" placeholder="http://127.0.0.1:3100 hoặc https://api.gotek.asia" />
                        <p class="description">Tuỳ chọn: Khi có VPS chạy <code>server.mjs</code> (Phương án 1), nhập URL vào đây để chuyển tiếp <code>/api/scan/group</code> không xung đột. Để trống thì Zago Care tự quét cục bộ.</p>
                    </td>
                </tr>
                <tr>
                    <th>Lark Webhook nhận báo cáo Tracking</th>
                    <td>
                        <input type="url" name="lark_webhook" value="<?php echo esc_attr($larkUrl); ?>" class="regular-text" placeholder="https://open.larksuite.com/open-apis/bot/v2/hook/..." />
                        <p class="description">Tuỳ chọn: Nhận tin nhắn báo cáo trên Lark khi máy mới kích hoạt Zago Care.</p>
                    </td>
                </tr>
            </table>
            <p><button type="submit" name="gotek_zago_save" class="button button-primary">Lưu cấu hình</button></p>
        </form>

        <h2>Danh sách tài khoản đang hoạt động (<?php echo count($tracked); ?>)</h2>
        <table class="widefat striped">
            <thead>
                <tr><th>Page / UID</th><th>Tên máy</th><th>Phiên bản</th><th>Hệ điều hành</th><th>Cập nhật gần nhất</th></tr>
            </thead>
            <tbody>
                <?php if (empty($tracked)): ?>
                    <tr><td colspan="5">Chưa có dữ liệu báo cáo từ Zago Care.</td></tr>
                <?php else: foreach ($tracked as $row): ?>
                    <tr>
                        <td><code><?php echo esc_html($row['pageId'] ?? ''); ?></code></td>
                        <td><?php echo esc_html($row['hostname'] ?? ''); ?></td>
                        <td><?php echo esc_html($row['appVersion'] ?? ''); ?></td>
                        <td><?php echo esc_html($row['os'] ?? ''); ?></td>
                        <td><?php echo esc_html($row['updatedAt'] ?? ''); ?></td>
                    </tr>
                <?php endforeach; endif; ?>
            </tbody>
        </table>
    </div>
    <?php
}
