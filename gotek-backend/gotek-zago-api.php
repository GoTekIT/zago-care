<?php
/**
 * Plugin Name: GoTek Zago Care API
 * Description: Cung cấp API Tracking, Kho nhóm chia sẻ, Form Leads -> Zalo 30s, Pipeline Sync, Chống trùng khách đa máy & Proxy dự phòng cho Zago Care tại https://gotek.asia (không xung đột với WordPress hoặc Node.js backend).
 * Version: 1.2.0
 * Author: GoTek Vietnam
 */

if (!defined('ABSPATH')) exit;

define('GOTEK_ZAGO_API_KEY', 'fb7457b7a39bdc9e742f08b657a8059a5e6a8fda6e32bfe0bfecf37eadf519eb');

// ── 1. Tự động đăng ký đường dẫn /api/* -> /wp-json/zago/v1/* (không xung đột WordPress) ──
add_action('init', function () {
    add_rewrite_rule('^api/health/?$', 'index.php?rest_route=/zago/v1/health', 'top');
    add_rewrite_rule('^api/tracking/page/?$', 'index.php?rest_route=/zago/v1/tracking/page', 'top');
    add_rewrite_rule('^api/shared-groups/submit/?$', 'index.php?rest_route=/zago/v1/shared-groups/submit', 'top');
    add_rewrite_rule('^api/shared-groups/list/?$', 'index.php?rest_route=/zago/v1/shared-groups/list', 'top');
    add_rewrite_rule('^api/scan/group/?$', 'index.php?rest_route=/zago/v1/scan/group', 'top');
    add_rewrite_rule('^api/leads/submit/?$', 'index.php?rest_route=/zago/v1/leads/submit', 'top');
    add_rewrite_rule('^api/leads/pending/?$', 'index.php?rest_route=/zago/v1/leads/pending', 'top');
    add_rewrite_rule('^api/leads/ack/?$', 'index.php?rest_route=/zago/v1/leads/ack', 'top');
    add_rewrite_rule('^api/pipeline/sync/?$', 'index.php?rest_route=/zago/v1/pipeline/sync', 'top');
    add_rewrite_rule('^api/pipeline/list/?$', 'index.php?rest_route=/zago/v1/pipeline/list', 'top');
    add_rewrite_rule('^api/dedup/check/?$', 'index.php?rest_route=/zago/v1/dedup/check', 'top');
    add_rewrite_rule('^api/dedup/register/?$', 'index.php?rest_route=/zago/v1/dedup/register', 'top');
});

register_activation_hook(__FILE__, function () {
    flush_rewrite_rules();
});
register_deactivation_hook(__FILE__, function () {
    flush_rewrite_rules();
});

function gotek_zago_is_authorized(WP_REST_Request $req) {
    $key = trim((string) $req->get_header('x-api-key'));
    if ($key === '') $key = trim((string) $req->get_param('api_key'));
    return hash_equals(GOTEK_ZAGO_API_KEY, $key);
}

function gotek_zago_normalize_phone($raw) {
    $digits = preg_replace('/\D+/', '', (string) $raw);
    if (strpos($digits, '84') === 0 && strlen($digits) >= 10) {
        return '0' . substr($digits, 2);
    }
    return $digits;
}

function gotek_zago_enqueue_lead($data) {
    $leads = get_option('gotek_zago_inbound_leads', []);
    if (!is_array($leads)) $leads = [];
    $id = 'lead_' . time() . '_' . wp_generate_password(6, false);
    $item = [
        'id' => $id,
        'name' => sanitize_text_field($data['name'] ?? 'Khách hàng mới'),
        'phone' => gotek_zago_normalize_phone($data['phone'] ?? ''),
        'email' => sanitize_email($data['email'] ?? ''),
        'service' => sanitize_text_field($data['service'] ?? 'dịch vụ GoTek'),
        'message' => sanitize_textarea_field($data['message'] ?? ''),
        'sourceUrl' => esc_url_raw($data['sourceUrl'] ?? home_url('/')),
        'status' => 'pending',
        'assignedAccountId' => '',
        'zaloUid' => '',
        'createdAt' => current_time('c'),
    ];
    array_unshift($leads, $item);
    $leads = array_slice($leads, 0, 500);
    update_option('gotek_zago_inbound_leads', $leads, false);

    // Chuyển tiếp tức thì sang Webhook trực tiếp của Zago Care nếu đã cấu hình (tuỳ chọn, dự phòng bằng polling /leads/pending)
    $pushUrl = trim((string) get_option('gotek_zago_push_webhook_url', ''));
    if ($pushUrl !== '') {
        wp_remote_post($pushUrl, [
            'timeout' => 6,
            'blocking' => false,
            'headers' => [
                'Content-Type' => 'application/json',
                'x-api-key' => GOTEK_ZAGO_API_KEY,
            ],
            'body' => wp_json_encode($item),
        ]);
    }
    return $item;
}

// Tự động bắt form Contact Form 7 (nếu site có cài CF7) — hoàn toàn không xung đột
add_action('wpcf7_mail_sent', function ($contact_form) {
    if (!class_exists('WPCF7_Submission')) return;
    $sub = WPCF7_Submission::get_instance();
    if (!$sub) return;
    $posted = $sub->get_posted_data();
    if (!is_array($posted)) return;
    $phone = $posted['your-phone'] ?? $posted['phone'] ?? $posted['tel'] ?? $posted['sdt'] ?? '';
    if (is_array($phone)) $phone = reset($phone);
    if (empty($phone)) return;
    $name = $posted['your-name'] ?? $posted['name'] ?? $posted['fullname'] ?? 'Khách website';
    if (is_array($name)) $name = reset($name);
    $email = $posted['your-email'] ?? $posted['email'] ?? '';
    if (is_array($email)) $email = reset($email);
    $service = $posted['your-subject'] ?? $posted['service'] ?? $contact_form->title();
    if (is_array($service)) $service = reset($service);
    $message = $posted['your-message'] ?? $posted['message'] ?? $posted['note'] ?? '';
    if (is_array($message)) $message = reset($message);
    gotek_zago_enqueue_lead([
        'name' => $name,
        'phone' => $phone,
        'email' => $email,
        'service' => $service,
        'message' => $message,
        'sourceUrl' => wp_get_referer() ?: home_url('/'),
    ]);
});

// Tự động bắt Elementor Pro Form (nếu site dùng Elementor Pro) — không xung đột
add_action('elementor_pro/forms/new_record', function ($record) {
    if (!is_object($record) || !method_exists($record, 'get')) return;
    $raw_fields = $record->get('fields');
    if (!is_array($raw_fields)) return;
    $map = [];
    foreach ($raw_fields as $id => $field) {
        $map[strtolower((string) $id)] = is_array($field) ? ($field['value'] ?? '') : '';
    }
    $phone = $map['phone'] ?? $map['tel'] ?? $map['sdt'] ?? $map['mobile'] ?? '';
    if (empty($phone)) return;
    gotek_zago_enqueue_lead([
        'name' => $map['name'] ?? $map['fullname'] ?? $map['ho_ten'] ?? 'Khách Elementor',
        'phone' => $phone,
        'email' => $map['email'] ?? '',
        'service' => $map['service'] ?? $map['dich_vu'] ?? $map['subject'] ?? 'dịch vụ GoTek',
        'message' => $map['message'] ?? $map['note'] ?? $map['noi_dung'] ?? '',
        'sourceUrl' => wp_get_referer() ?: home_url('/'),
    ]);
}, 10, 1);

// ── 2. REST API Endpoints (Phương án 2 chạy trực tiếp trên WordPress + dự phòng Phương án 1) ──
add_action('rest_api_init', function () {
    // GET /api/health
    register_rest_route('zago/v1', '/health', [
        'methods' => 'GET',
        'permission_callback' => '__return_true',
        'callback' => function () {
            $leads = get_option('gotek_zago_inbound_leads', []);
            $pendingLeads = is_array($leads) ? count(array_filter($leads, function ($l) {
                return ($l['status'] ?? '') === 'pending';
            })) : 0;
            return new WP_REST_Response([
                'success' => true,
                'pluginVersion' => '1.2.0',
                'host' => home_url('/'),
                'pendingLeads' => $pendingLeads,
                'nodeFallbackConfigured' => trim((string) get_option('gotek_zago_node_fallback_url', '')) !== '',
                'time' => current_time('c'),
            ], 200);
        },
    ]);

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

            return new WP_REST_Response([
                'success' => true,
                'message' => 'OK',
                'upserted' => $upserted,
                'totalTracked' => count($store),
            ], 200);
        },
    ]);

    // POST /api/scan/group — Chuyển tiếp Node.js (Phương án 1) nếu có, không thì trả USE_LOCAL_SCAN
    register_rest_route('zago/v1', '/scan/group', [
        'methods' => 'POST',
        'permission_callback' => '__return_true',
        'callback' => function (WP_REST_Request $req) {
            if (!gotek_zago_is_authorized($req)) {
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
                'error' => 'Chưa cấu hình máy chủ Node.js (Phương án 1) — Zago Care sẽ tự động chuyển dự phòng.',
            ], 200);
        },
    ]);

    // POST /api/leads/submit — Nhận Form đăng ký từ bất kỳ form nào trên gotek.asia (JS / Webhook / Landing page)
    register_rest_route('zago/v1', '/leads/submit', [
        'methods' => 'POST',
        'permission_callback' => '__return_true',
        'callback' => function (WP_REST_Request $req) {
            $b = $req->get_json_params();
            if (!is_array($b) || empty($b)) $b = $req->get_body_params();
            $phone = gotek_zago_normalize_phone($b['phone'] ?? $b['tel'] ?? $b['sdt'] ?? '');
            if (strlen($phone) < 9) {
                return new WP_REST_Response(['success' => false, 'error' => 'Số điện thoại không hợp lệ'], 400);
            }
            $item = gotek_zago_enqueue_lead([
                'name' => $b['name'] ?? $b['full_name'] ?? 'Khách hàng mới',
                'phone' => $phone,
                'email' => $b['email'] ?? '',
                'service' => $b['service'] ?? $b['subject'] ?? 'dịch vụ GoTek',
                'message' => $b['message'] ?? $b['note'] ?? '',
                'sourceUrl' => $b['sourceUrl'] ?? $b['source_url'] ?? wp_get_referer() ?: home_url('/'),
            ]);
            return new WP_REST_Response(['success' => true, 'lead' => $item], 200);
        },
    ]);

    // GET /api/leads/pending — Zago Care kéo danh sách khách mới mỗi 30s (không cần mở port / ngrok)
    register_rest_route('zago/v1', '/leads/pending', [
        'methods' => 'GET',
        'permission_callback' => '__return_true',
        'callback' => function (WP_REST_Request $req) {
            if (!gotek_zago_is_authorized($req)) {
                return new WP_REST_Response(['success' => false, 'error' => 'Unauthorized'], 401);
            }
            $leads = get_option('gotek_zago_inbound_leads', []);
            if (!is_array($leads)) $leads = [];
            $pending = array_values(array_filter($leads, function ($l) {
                return ($l['status'] ?? '') === 'pending';
            }));
            return new WP_REST_Response(['success' => true, 'leads' => array_slice($pending, 0, 20)], 200);
        },
    ]);

    // POST /api/leads/ack — Zago Care xác nhận đã tự chào Zalo xong
    register_rest_route('zago/v1', '/leads/ack', [
        'methods' => 'POST',
        'permission_callback' => '__return_true',
        'callback' => function (WP_REST_Request $req) {
            if (!gotek_zago_is_authorized($req)) {
                return new WP_REST_Response(['success' => false, 'error' => 'Unauthorized'], 401);
            }
            $b = $req->get_json_params();
            $id = sanitize_text_field($b['id'] ?? '');
            $leads = get_option('gotek_zago_inbound_leads', []);
            if (!is_array($leads)) $leads = [];
            $updated = false;
            foreach ($leads as &$l) {
                if (($l['id'] ?? '') === $id) {
                    $l['status'] = sanitize_text_field($b['status'] ?? 'greeted');
                    $l['assignedAccountId'] = sanitize_text_field($b['assignedAccountId'] ?? '');
                    $l['zaloUid'] = sanitize_text_field($b['zaloUid'] ?? '');
                    $l['processedAt'] = current_time('c');
                    $updated = true;
                    break;
                }
            }
            unset($l);
            if ($updated) update_option('gotek_zago_inbound_leads', $leads, false);
            return new WP_REST_Response(['success' => true, 'updated' => $updated], 200);
        },
    ]);

    // POST /api/dedup/check — Kiểm tra chống nhắn trùng khách hàng giữa nhiều máy Zago Care
    register_rest_route('zago/v1', '/dedup/check', [
        'methods' => 'POST',
        'permission_callback' => '__return_true',
        'callback' => function (WP_REST_Request $req) {
            if (!gotek_zago_is_authorized($req)) {
                return new WP_REST_Response(['success' => false, 'error' => 'Unauthorized'], 401);
            }
            $b = $req->get_json_params();
            $phone = gotek_zago_normalize_phone($b['phone'] ?? '');
            $accountId = sanitize_text_field($b['accountId'] ?? '');
            $map = get_option('gotek_zago_dedup_contacts', []);
            if (!is_array($map)) $map = [];
            if ($phone !== '' && isset($map[$phone])) {
                $rec = $map[$phone];
                $ageSec = time() - intval($rec['ts'] ?? 0);
                if ($ageSec <= 7 * 86400 && ($rec['accountId'] ?? '') !== $accountId) {
                    return new WP_REST_Response([
                        'success' => true,
                        'duplicate' => true,
                        'ownerAccount' => $rec['accountId'] ?? '',
                        'contactedAt' => $rec['at'] ?? '',
                    ], 200);
                }
            }
            return new WP_REST_Response(['success' => true, 'duplicate' => false], 200);
        },
    ]);

    // POST /api/dedup/register — Ghi nhận khách hàng đang được tài khoản này chăm sóc
    register_rest_route('zago/v1', '/dedup/register', [
        'methods' => 'POST',
        'permission_callback' => '__return_true',
        'callback' => function (WP_REST_Request $req) {
            if (!gotek_zago_is_authorized($req)) {
                return new WP_REST_Response(['success' => false, 'error' => 'Unauthorized'], 401);
            }
            $b = $req->get_json_params();
            $phone = gotek_zago_normalize_phone($b['phone'] ?? '');
            if ($phone === '') return new WP_REST_Response(['success' => false], 400);
            $map = get_option('gotek_zago_dedup_contacts', []);
            if (!is_array($map)) $map = [];
            $map[$phone] = [
                'accountId' => sanitize_text_field($b['accountId'] ?? ''),
                'zaloUid' => sanitize_text_field($b['zaloUid'] ?? ''),
                'name' => sanitize_text_field($b['name'] ?? ''),
                'ts' => time(),
                'at' => current_time('c'),
            ];
            if (count($map) > 5000) $map = array_slice($map, -5000, null, true);
            update_option('gotek_zago_dedup_contacts', $map, false);
            return new WP_REST_Response(['success' => true], 200);
        },
    ]);

    // POST /api/pipeline/sync & GET /api/pipeline/list — Sao lưu & đồng bộ Kanban Pipeline lên gotek.asia
    register_rest_route('zago/v1', '/pipeline/sync', [
        'methods' => 'POST',
        'permission_callback' => '__return_true',
        'callback' => function (WP_REST_Request $req) {
            if (!gotek_zago_is_authorized($req)) {
                return new WP_REST_Response(['success' => false, 'error' => 'Unauthorized'], 401);
            }
            $b = $req->get_json_params();
            $leads = is_array($b['leads'] ?? null) ? array_slice($b['leads'], 0, 500) : [];
            update_option('gotek_zago_pipeline_snapshot', [
                'updatedAt' => current_time('c'),
                'count' => count($leads),
                'leads' => $leads,
            ], false);
            return new WP_REST_Response(['success' => true, 'synced' => count($leads)], 200);
        },
    ]);

    register_rest_route('zago/v1', '/pipeline/list', [
        'methods' => 'GET',
        'permission_callback' => '__return_true',
        'callback' => function (WP_REST_Request $req) {
            if (!gotek_zago_is_authorized($req)) {
                return new WP_REST_Response(['success' => false, 'error' => 'Unauthorized'], 401);
            }
            $snap = get_option('gotek_zago_pipeline_snapshot', ['updatedAt' => '', 'count' => 0, 'leads' => []]);
            return new WP_REST_Response(['success' => true, 'snapshot' => $snap], 200);
        },
    ]);

    // POST /api/shared-groups/submit
    register_rest_route('zago/v1', '/shared-groups/submit', [
        'methods' => 'POST',
        'permission_callback' => '__return_true',
        'callback' => function (WP_REST_Request $req) {
            if (!gotek_zago_is_authorized($req)) {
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
                'category' => ['id' => intval($b['category_id'] ?? 99), 'name' => 'GoTek', 'icon' => 'GoTek'],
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
        update_option('gotek_zago_push_webhook_url', esc_url_raw(trim($_POST['push_webhook_url'] ?? '')));
        update_option('gotek_zago_lark_webhook', esc_url_raw(trim($_POST['lark_webhook'] ?? '')));
        flush_rewrite_rules();
        echo '<div class="updated"><p>Đã lưu cấu hình GoTek Zago API v1.2.0 & làm mới đường dẫn thành công!</p></div>';
    }
    $nodeUrl = get_option('gotek_zago_node_fallback_url', '');
    $pushUrl = get_option('gotek_zago_push_webhook_url', '');
    $larkUrl = get_option('gotek_zago_lark_webhook', '');
    $tracked = get_option('gotek_zago_tracking_pages', []);
    $leads = get_option('gotek_zago_inbound_leads', []);
    if (!is_array($tracked)) $tracked = [];
    if (!is_array($leads)) $leads = [];
    ?>
    <div class="wrap">
        <h1>GoTek Zago Care API v1.2.0 (gotek.asia)</h1>
        <form method="post" style="max-width:820px;background:#fff;padding:16px;border:1px solid #ccd0d4;border-radius:6px;margin-bottom:20px;">
            <?php wp_nonce_field('gotek_zago_settings'); ?>
            <table class="form-table">
                <tr>
                    <th>URL Node.js dự phòng (Phương án 1)</th>
                    <td>
                        <input type="url" name="node_fallback_url" value="<?php echo esc_attr($nodeUrl); ?>" class="regular-text" placeholder="http://127.0.0.1:3100 hoặc https://api.gotek.asia" />
                        <p class="description">Tuỳ chọn: chuyển tiếp <code>/api/scan/group</code> sang Node.js không xung đột.</p>
                    </td>
                </tr>
                <tr>
                    <th>Webhook Zago Care (Đẩy lead tức thì)</th>
                    <td>
                        <input type="url" name="push_webhook_url" value="<?php echo esc_attr($pushUrl); ?>" class="regular-text" placeholder="https://tunnel-zago-cua-ban/api/v1/webhooks/gotek-lead" />
                        <p class="description">Tuỳ chọn: Nếu để trống, Zago Care vẫn tự kéo lead mới mỗi 30 giây qua <code>/wp-json/zago/v1/leads/pending</code> (không cần mở port).</p>
                    </td>
                </tr>
                <tr>
                    <th>Lark Webhook nhận báo cáo</th>
                    <td>
                        <input type="url" name="lark_webhook" value="<?php echo esc_attr($larkUrl); ?>" class="regular-text" placeholder="https://open.larksuite.com/open-apis/bot/v2/hook/..." />
                    </td>
                </tr>
            </table>
            <p><button type="submit" name="gotek_zago_save" class="button button-primary">Lưu cấu hình & Làm mới API</button></p>
        </form>

        <h2>Khách hàng đăng ký từ Form Website gần nhất (<?php echo count($leads); ?>)</h2>
        <p class="description">Plugin tự động bắt Contact Form 7, Elementor Pro Form hoặc POST JSON về <code><?php echo esc_html(home_url('/wp-json/zago/v1/leads/submit')); ?></code>.</p>
        <table class="widefat striped" style="margin-bottom:20px;">
            <thead><tr><th>Thời gian</th><th>Khách hàng</th><th>SĐT</th><th>Dịch vụ</th><th>Trạng thái Zalo</th></tr></thead>
            <tbody>
                <?php if (empty($leads)): ?>
                    <tr><td colspan="5">Chưa có khách đăng ký từ Form Website.</td></tr>
                <?php else: foreach (array_slice($leads, 0, 20) as $l): ?>
                    <tr>
                        <td><?php echo esc_html($l['createdAt'] ?? ''); ?></td>
                        <td><strong><?php echo esc_html($l['name'] ?? ''); ?></strong></td>
                        <td><code><?php echo esc_html($l['phone'] ?? ''); ?></code></td>
                        <td><?php echo esc_html($l['service'] ?? ''); ?></td>
                        <td><code><?php echo esc_html($l['status'] ?? 'pending'); ?></code></td>
                    </tr>
                <?php endforeach; endif; ?>
            </tbody>
        </table>

        <h2>Tài khoản Zago Care đang hoạt động (<?php echo count($tracked); ?>)</h2>
        <table class="widefat striped">
            <thead><tr><th>Page / UID</th><th>Tên máy</th><th>Phiên bản</th><th>Hệ điều hành</th><th>Cập nhật</th></tr></thead>
            <tbody>
                <?php if (empty($tracked)): ?>
                    <tr><td colspan="5">Chưa có dữ liệu báo cáo.</td></tr>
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
