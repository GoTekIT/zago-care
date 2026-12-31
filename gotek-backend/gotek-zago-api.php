<?php
/**
 * Plugin Name: GoTek Zago Care API
 * Description: Cung cấp API Tracking, Kho nhóm chia sẻ, Form Leads -> Zalo 30s, Pipeline Sync, Chống trùng khách đa máy & Proxy dự phòng cho Zago Care tại https://gotek.asia (không xung đột với WordPress hoặc Node.js backend).
 * Version: 1.2.3
 * Author: GoTek Vietnam
 */

if (!defined('ABSPATH')) {
    exit;
}

if (defined('GOTEK_ZAGO_API_LOADED')) {
    return;
}
define('GOTEK_ZAGO_API_LOADED', true);

if (!defined('GOTEK_ZAGO_API_KEY')) {
    define('GOTEK_ZAGO_API_KEY', 'fb7457b7a39bdc9e742f08b657a8059a5e6a8fda6e32bfe0bfecf37eadf519eb');
}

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

if (!function_exists('gotek_zago_is_authorized')) {
    function gotek_zago_is_authorized($req) {
        $key = trim((string) $req->get_header('x-api-key'));
        if ($key === '') {
            $key = trim((string) $req->get_param('api_key'));
        }
        return hash_equals(GOTEK_ZAGO_API_KEY, $key);
    }
}

if (!function_exists('gotek_zago_normalize_phone')) {
    function gotek_zago_normalize_phone($raw) {
        $digits = preg_replace('/\D+/', '', (string) $raw);
        if (strpos($digits, '84') === 0 && strlen($digits) >= 10) {
            return '0' . substr($digits, 2);
        }
        return $digits;
    }
}

if (!function_exists('gotek_zago_enqueue_lead')) {
    function gotek_zago_enqueue_lead($data) {
        $leads = get_option('gotek_zago_inbound_leads', array());
        if (!is_array($leads)) {
            $leads = array();
        }
        $id = 'lead_' . time() . '_' . wp_generate_password(6, false);
        $item = array(
            'id' => $id,
            'name' => sanitize_text_field(isset($data['name']) ? $data['name'] : 'Khách hàng mới'),
            'phone' => gotek_zago_normalize_phone(isset($data['phone']) ? $data['phone'] : ''),
            'email' => sanitize_email(isset($data['email']) ? $data['email'] : ''),
            'service' => sanitize_text_field(isset($data['service']) ? $data['service'] : 'dịch vụ GoTek'),
            'message' => sanitize_textarea_field(isset($data['message']) ? $data['message'] : ''),
            'sourceUrl' => esc_url_raw(!empty($data['sourceUrl']) ? $data['sourceUrl'] : home_url('/')),
            'status' => 'pending',
            'assignedAccountId' => '',
            'zaloUid' => '',
            'createdAt' => current_time('c'),
        );
        array_unshift($leads, $item);
        $leads = array_slice($leads, 0, 500);
        update_option('gotek_zago_inbound_leads', $leads, false);

        $pushUrl = trim((string) get_option('gotek_zago_push_webhook_url', ''));
        if ($pushUrl !== '') {
            wp_remote_post($pushUrl, array(
                'timeout' => 6,
                'blocking' => false,
                'headers' => array(
                    'Content-Type' => 'application/json',
                    'x-api-key' => GOTEK_ZAGO_API_KEY,
                ),
                'body' => wp_json_encode($item),
            ));
        }
        return $item;
    }
}

// Tự động bắt form Contact Form 7 (nếu site có cài CF7) — hoàn toàn không xung đột
add_action('wpcf7_mail_sent', function ($contact_form) {
    if (!class_exists('WPCF7_Submission')) {
        return;
    }
    $sub = WPCF7_Submission::get_instance();
    if (!$sub) {
        return;
    }
    $posted = $sub->get_posted_data();
    if (!is_array($posted)) {
        return;
    }
    $phone = '';
    foreach (array('your-phone', 'phone', 'tel', 'sdt', 'mobile') as $k) {
        if (!empty($posted[$k])) {
            $phone = is_array($posted[$k]) ? reset($posted[$k]) : $posted[$k];
            break;
        }
    }
    if (empty($phone)) {
        return;
    }
    $name = 'Khách website';
    foreach (array('your-name', 'name', 'fullname', 'ho_ten') as $k) {
        if (!empty($posted[$k])) {
            $name = is_array($posted[$k]) ? reset($posted[$k]) : $posted[$k];
            break;
        }
    }
    $email = '';
    foreach (array('your-email', 'email') as $k) {
        if (!empty($posted[$k])) {
            $email = is_array($posted[$k]) ? reset($posted[$k]) : $posted[$k];
            break;
        }
    }
    $service = method_exists($contact_form, 'title') ? $contact_form->title() : 'dịch vụ GoTek';
    foreach (array('your-subject', 'service', 'dich_vu') as $k) {
        if (!empty($posted[$k])) {
            $service = is_array($posted[$k]) ? reset($posted[$k]) : $posted[$k];
            break;
        }
    }
    $message = '';
    foreach (array('your-message', 'message', 'note', 'noi_dung') as $k) {
        if (!empty($posted[$k])) {
            $message = is_array($posted[$k]) ? reset($posted[$k]) : $posted[$k];
            break;
        }
    }
    $ref = wp_get_referer();
    gotek_zago_enqueue_lead(array(
        'name' => $name,
        'phone' => $phone,
        'email' => $email,
        'service' => $service,
        'message' => $message,
        'sourceUrl' => $ref ? $ref : home_url('/'),
    ));
});

// Tự động bắt Elementor Pro Form (nếu site dùng Elementor Pro) — không xung đột
add_action('elementor_pro/forms/new_record', function ($record) {
    if (!is_object($record) || !method_exists($record, 'get')) {
        return;
    }
    $raw_fields = $record->get('fields');
    if (!is_array($raw_fields)) {
        return;
    }
    $map = array();
    foreach ($raw_fields as $id => $field) {
        $map[strtolower((string) $id)] = is_array($field) && isset($field['value']) ? $field['value'] : '';
    }
    $phone = '';
    foreach (array('phone', 'tel', 'sdt', 'mobile') as $k) {
        if (!empty($map[$k])) {
            $phone = $map[$k];
            break;
        }
    }
    if (empty($phone)) {
        return;
    }
    $ref = wp_get_referer();
    gotek_zago_enqueue_lead(array(
        'name' => !empty($map['name']) ? $map['name'] : (!empty($map['fullname']) ? $map['fullname'] : (!empty($map['ho_ten']) ? $map['ho_ten'] : 'Khách Elementor')),
        'phone' => $phone,
        'email' => isset($map['email']) ? $map['email'] : '',
        'service' => !empty($map['service']) ? $map['service'] : (!empty($map['dich_vu']) ? $map['dich_vu'] : (!empty($map['subject']) ? $map['subject'] : 'dịch vụ GoTek')),
        'message' => !empty($map['message']) ? $map['message'] : (!empty($map['note']) ? $map['note'] : (isset($map['noi_dung']) ? $map['noi_dung'] : '')),
        'sourceUrl' => $ref ? $ref : home_url('/'),
    ));
}, 10, 1);

// ── 2. REST API Endpoints (Phương án 2 chạy trực tiếp trên WordPress + dự phòng Phương án 1) ──
add_action('rest_api_init', function () {
    // GET /api/health
    register_rest_route('zago/v1', '/health', array(
        'methods' => 'GET',
        'permission_callback' => '__return_true',
        'callback' => function () {
            $leads = get_option('gotek_zago_inbound_leads', array());
            $pendingLeads = 0;
            if (is_array($leads)) {
                foreach ($leads as $l) {
                    if (isset($l['status']) && $l['status'] === 'pending') {
                        $pendingLeads++;
                    }
                }
            }
            return new WP_REST_Response(array(
                'success' => true,
                'pluginVersion' => '1.2.3',
                'host' => home_url('/'),
                'pendingLeads' => $pendingLeads,
                'nodeFallbackConfigured' => trim((string) get_option('gotek_zago_node_fallback_url', '')) !== '',
                'rosterApiAvailable' => trim((string) get_option('gotek_zago_node_fallback_url', '')) !== '',
                'time' => current_time('c'),
            ), 200);
        },
    ));

    // POST /api/tracking/page
    register_rest_route('zago/v1', '/tracking/page', array(
        'methods' => 'POST',
        'permission_callback' => '__return_true',
        'callback' => function ($req) {
            $body = $req->get_json_params();
            if (!is_array($body)) {
                $body = array();
            }
            $pages = isset($body['pages']) && is_array($body['pages']) ? $body['pages'] : array();
            $store = get_option('gotek_zago_tracking_pages', array());
            if (!is_array($store)) {
                $store = array();
            }
            $now = current_time('mysql');
            $upserted = 0;

            foreach ($pages as $p) {
                if (empty($p['pageId'])) {
                    continue;
                }
                $pid = sanitize_text_field($p['pageId']);
                $store[$pid] = array(
                    'pageId' => $pid,
                    'machineId' => sanitize_text_field(isset($p['machineId']) ? $p['machineId'] : ''),
                    'appVersion' => sanitize_text_field(isset($body['appVersion']) ? $body['appVersion'] : ''),
                    'os' => sanitize_text_field(isset($body['os']) ? $body['os'] : ''),
                    'hostname' => sanitize_text_field(isset($body['hostname']) ? $body['hostname'] : ''),
                    'ip' => sanitize_text_field(isset($_SERVER['REMOTE_ADDR']) ? $_SERVER['REMOTE_ADDR'] : ''),
                    'lastTrackedAt' => sanitize_text_field(isset($p['lastTrackedAt']) ? $p['lastTrackedAt'] : $now),
                    'updatedAt' => $now,
                );
                $upserted++;
            }
            update_option('gotek_zago_tracking_pages', $store, false);

            return new WP_REST_Response(array(
                'success' => true,
                'message' => 'OK',
                'upserted' => $upserted,
                'totalTracked' => count($store),
            ), 200);
        },
    ));

    add_filter('rest_allowed_cors_headers', function ($headers, $request) {
        if (strpos($request->get_route(), '/zago/v1/') === 0) {
            $headers[] = 'X-API-Key';
        }
        return $headers;
    }, 10, 2);

    // Forward only to the configured GoTek Node service. The scan never persists the request body.
    $scan_group = array(
        'methods' => 'POST',
        'permission_callback' => function ($req) { return gotek_zago_is_authorized($req); },
        'callback' => function ($req) {
            $node_base = rtrim(trim((string) get_option('gotek_zago_node_fallback_url', '')), '/');
            $node_scheme = wp_parse_url($node_base, PHP_URL_SCHEME);
            $node_host = wp_parse_url($node_base, PHP_URL_HOST);
            $is_local = in_array($node_host, array('127.0.0.1', 'localhost', '[::1]'), true);
            if (!$node_host || ($node_scheme !== 'https' && !($node_scheme === 'http' && $is_local))) {
                return new WP_REST_Response(array(
                    'success' => false, 'code' => 'USE_LOCAL_SCAN',
                    'error' => 'Máy chủ GoTek chưa bật dịch vụ đọc danh sách nhóm Zalo.',
                ), 503, array('Cache-Control' => 'no-store'));
            }
            $node_key = defined('GOTEK_ZAGO_NODE_SCAN_KEY') ? GOTEK_ZAGO_NODE_SCAN_KEY : GOTEK_ZAGO_API_KEY;
            $resp = wp_remote_post($node_base . '/api/zalo/v1/groups/members', array(
                'timeout' => 45,
                'redirection' => 0,
                'headers' => array(
                    'Content-Type' => 'application/json',
                    'x-api-key' => $node_key,
                ),
                'body' => $req->get_body(),
            ));
            if (!is_wp_error($resp)) {
                $code = wp_remote_retrieve_response_code($resp);
                $decoded = json_decode(wp_remote_retrieve_body($resp), true);
                if (is_array($decoded) && $code >= 200 && $code < 600) {
                    $headers = array('Cache-Control' => 'no-store');
                    $retry_after = wp_remote_retrieve_header($resp, 'retry-after');
                    if ($code === 429 && is_string($retry_after) && ctype_digit($retry_after)) {
                        $headers['Retry-After'] = $retry_after;
                    }
                    return new WP_REST_Response($decoded, $code, $headers);
                }
            }
            return new WP_REST_Response(array(
                'success' => false, 'code' => 'GOTEK_UNREACHABLE',
                'error' => 'Dịch vụ danh sách nhóm GoTek chưa phản hồi.',
            ), 502, array('Cache-Control' => 'no-store'));
        },
    );
    register_rest_route('zago/v1', '/scan/group', $scan_group);
    register_rest_route('zago/v1', '/groups/members', $scan_group);

    // POST /api/leads/submit
    register_rest_route('zago/v1', '/leads/submit', array(
        'methods' => 'POST',
        'permission_callback' => '__return_true',
        'callback' => function ($req) {
            $b = $req->get_json_params();
            if (!is_array($b) || empty($b)) {
                $b = $req->get_body_params();
            }
            if (!is_array($b)) {
                $b = array();
            }
            $rawPhone = !empty($b['phone']) ? $b['phone'] : (!empty($b['tel']) ? $b['tel'] : (isset($b['sdt']) ? $b['sdt'] : ''));
            $phone = gotek_zago_normalize_phone($rawPhone);
            if (strlen($phone) < 9) {
                return new WP_REST_Response(array('success' => false, 'error' => 'Số điện thoại không hợp lệ'), 400);
            }
            $refUrl = wp_get_referer();
            $sourceUrl = !empty($b['sourceUrl']) ? $b['sourceUrl'] : (!empty($b['source_url']) ? $b['source_url'] : ($refUrl ? $refUrl : home_url('/')));
            $item = gotek_zago_enqueue_lead(array(
                'name' => !empty($b['name']) ? $b['name'] : (!empty($b['full_name']) ? $b['full_name'] : 'Khách hàng mới'),
                'phone' => $phone,
                'email' => isset($b['email']) ? $b['email'] : '',
                'service' => !empty($b['service']) ? $b['service'] : (!empty($b['subject']) ? $b['subject'] : 'dịch vụ GoTek'),
                'message' => !empty($b['message']) ? $b['message'] : (isset($b['note']) ? $b['note'] : ''),
                'sourceUrl' => $sourceUrl,
            ));
            return new WP_REST_Response(array('success' => true, 'lead' => $item), 200);
        },
    ));

    // GET /api/leads/pending
    register_rest_route('zago/v1', '/leads/pending', array(
        'methods' => 'GET',
        'permission_callback' => '__return_true',
        'callback' => function ($req) {
            if (!gotek_zago_is_authorized($req)) {
                return new WP_REST_Response(array('success' => false, 'error' => 'Unauthorized'), 401);
            }
            $leads = get_option('gotek_zago_inbound_leads', array());
            if (!is_array($leads)) {
                $leads = array();
            }
            $pending = array();
            foreach ($leads as $l) {
                if (isset($l['status']) && $l['status'] === 'pending') {
                    $pending[] = $l;
                }
            }
            return new WP_REST_Response(array('success' => true, 'leads' => array_slice($pending, 0, 20)), 200);
        },
    ));

    // POST /api/leads/ack
    register_rest_route('zago/v1', '/leads/ack', array(
        'methods' => 'POST',
        'permission_callback' => '__return_true',
        'callback' => function ($req) {
            if (!gotek_zago_is_authorized($req)) {
                return new WP_REST_Response(array('success' => false, 'error' => 'Unauthorized'), 401);
            }
            $b = $req->get_json_params();
            if (!is_array($b)) {
                $b = array();
            }
            $id = sanitize_text_field(isset($b['id']) ? $b['id'] : '');
            $leads = get_option('gotek_zago_inbound_leads', array());
            if (!is_array($leads)) {
                $leads = array();
            }
            $updated = false;
            foreach ($leads as $idx => $l) {
                if (isset($l['id']) && $l['id'] === $id) {
                    $leads[$idx]['status'] = sanitize_text_field(isset($b['status']) ? $b['status'] : 'greeted');
                    $leads[$idx]['assignedAccountId'] = sanitize_text_field(isset($b['assignedAccountId']) ? $b['assignedAccountId'] : '');
                    $leads[$idx]['zaloUid'] = sanitize_text_field(isset($b['zaloUid']) ? $b['zaloUid'] : '');
                    $leads[$idx]['processedAt'] = current_time('c');
                    $updated = true;
                    break;
                }
            }
            if ($updated) {
                update_option('gotek_zago_inbound_leads', $leads, false);
            }
            return new WP_REST_Response(array('success' => true, 'updated' => $updated), 200);
        },
    ));

    // POST /api/dedup/check
    register_rest_route('zago/v1', '/dedup/check', array(
        'methods' => 'POST',
        'permission_callback' => '__return_true',
        'callback' => function ($req) {
            if (!gotek_zago_is_authorized($req)) {
                return new WP_REST_Response(array('success' => false, 'error' => 'Unauthorized'), 401);
            }
            $b = $req->get_json_params();
            if (!is_array($b)) {
                $b = array();
            }
            $phone = gotek_zago_normalize_phone(isset($b['phone']) ? $b['phone'] : '');
            $accountId = sanitize_text_field(isset($b['accountId']) ? $b['accountId'] : '');
            $map = get_option('gotek_zago_dedup_contacts', array());
            if (!is_array($map)) {
                $map = array();
            }
            if ($phone !== '' && isset($map[$phone])) {
                $rec = $map[$phone];
                $ageSec = time() - intval(isset($rec['ts']) ? $rec['ts'] : 0);
                if ($ageSec <= 7 * 86400 && (isset($rec['accountId']) ? $rec['accountId'] : '') !== $accountId) {
                    return new WP_REST_Response(array(
                        'success' => true,
                        'duplicate' => true,
                        'ownerAccount' => isset($rec['accountId']) ? $rec['accountId'] : '',
                        'contactedAt' => isset($rec['at']) ? $rec['at'] : '',
                    ), 200);
                }
            }
            return new WP_REST_Response(array('success' => true, 'duplicate' => false), 200);
        },
    ));

    // POST /api/dedup/register
    register_rest_route('zago/v1', '/dedup/register', array(
        'methods' => 'POST',
        'permission_callback' => '__return_true',
        'callback' => function ($req) {
            if (!gotek_zago_is_authorized($req)) {
                return new WP_REST_Response(array('success' => false, 'error' => 'Unauthorized'), 401);
            }
            $b = $req->get_json_params();
            if (!is_array($b)) {
                $b = array();
            }
            $phone = gotek_zago_normalize_phone(isset($b['phone']) ? $b['phone'] : '');
            if ($phone === '') {
                return new WP_REST_Response(array('success' => false), 400);
            }
            $map = get_option('gotek_zago_dedup_contacts', array());
            if (!is_array($map)) {
                $map = array();
            }
            $map[$phone] = array(
                'accountId' => sanitize_text_field(isset($b['accountId']) ? $b['accountId'] : ''),
                'zaloUid' => sanitize_text_field(isset($b['zaloUid']) ? $b['zaloUid'] : ''),
                'name' => sanitize_text_field(isset($b['name']) ? $b['name'] : ''),
                'ts' => time(),
                'at' => current_time('c'),
            );
            if (count($map) > 5000) {
                $map = array_slice($map, -5000, null, true);
            }
            update_option('gotek_zago_dedup_contacts', $map, false);
            return new WP_REST_Response(array('success' => true), 200);
        },
    ));

    // POST /api/pipeline/sync
    register_rest_route('zago/v1', '/pipeline/sync', array(
        'methods' => 'POST',
        'permission_callback' => '__return_true',
        'callback' => function ($req) {
            if (!gotek_zago_is_authorized($req)) {
                return new WP_REST_Response(array('success' => false, 'error' => 'Unauthorized'), 401);
            }
            $b = $req->get_json_params();
            $leads = (is_array($b) && isset($b['leads']) && is_array($b['leads'])) ? array_slice($b['leads'], 0, 500) : array();
            update_option('gotek_zago_pipeline_snapshot', array(
                'updatedAt' => current_time('c'),
                'count' => count($leads),
                'leads' => $leads,
            ), false);
            return new WP_REST_Response(array('success' => true, 'synced' => count($leads)), 200);
        },
    ));

    // GET /api/pipeline/list
    register_rest_route('zago/v1', '/pipeline/list', array(
        'methods' => 'GET',
        'permission_callback' => '__return_true',
        'callback' => function ($req) {
            if (!gotek_zago_is_authorized($req)) {
                return new WP_REST_Response(array('success' => false, 'error' => 'Unauthorized'), 401);
            }
            $snap = get_option('gotek_zago_pipeline_snapshot', array('updatedAt' => '', 'count' => 0, 'leads' => array()));
            return new WP_REST_Response(array('success' => true, 'snapshot' => $snap), 200);
        },
    ));

    // POST /api/shared-groups/submit
    register_rest_route('zago/v1', '/shared-groups/submit', array(
        'methods' => 'POST',
        'permission_callback' => '__return_true',
        'callback' => function ($req) {
            if (!gotek_zago_is_authorized($req)) {
                return new WP_REST_Response(array('success' => false, 'message' => 'Unauthorized'), 401);
            }
            $b = $req->get_json_params();
            if (!is_array($b)) {
                $b = array();
            }
            $list = get_option('gotek_zago_shared_groups', array());
            if (!is_array($list)) {
                $list = array();
            }
            $share_id = 'sg_' . time() . '_' . wp_generate_password(5, false);
            array_unshift($list, array(
                'share_id' => $share_id,
                'group_id' => sanitize_text_field(isset($b['group_id']) ? $b['group_id'] : ''),
                'group_name' => sanitize_text_field(isset($b['group_name']) ? $b['group_name'] : ''),
                'group_avatar' => esc_url_raw(isset($b['group_avatar']) ? $b['group_avatar'] : ''),
                'group_link' => esc_url_raw(isset($b['group_link']) ? $b['group_link'] : ''),
                'member_count' => intval(isset($b['member_count']) ? $b['member_count'] : 0),
                'category' => array('id' => intval(isset($b['category_id']) ? $b['category_id'] : 99), 'name' => 'GoTek', 'icon' => 'GoTek'),
                'note' => sanitize_textarea_field(isset($b['note']) ? $b['note'] : ''),
                'submitted_by' => sanitize_text_field(isset($b['page_id']) ? $b['page_id'] : ''),
                'approved_at' => current_time('c'),
                'status' => 'approved',
            ));
            update_option('gotek_zago_shared_groups', $list, false);
            return new WP_REST_Response(array(
                'success' => true,
                'share_id' => $share_id,
                'status' => 'approved',
                'message' => 'Đã chia sẻ nhóm lên hệ thống GoTek!',
            ), 200);
        },
    ));

    // GET /api/shared-groups/list
    register_rest_route('zago/v1', '/shared-groups/list', array(
        'methods' => 'GET',
        'permission_callback' => '__return_true',
        'callback' => function ($req) {
            $list = get_option('gotek_zago_shared_groups', array());
            if (!is_array($list)) {
                $list = array();
            }
            $catId = $req->get_param('category_id');
            if ($catId !== null && $catId !== '') {
                $filtered = array();
                foreach ($list as $item) {
                    if (intval(isset($item['category']['id']) ? $item['category']['id'] : 0) === intval($catId)) {
                        $filtered[] = $item;
                    }
                }
                $list = $filtered;
            }
            $pageParam = $req->get_param('page');
            $limitParam = $req->get_param('limit');
            $page = max(1, intval($pageParam ? $pageParam : 1));
            $limit = min(100, max(1, intval($limitParam ? $limitParam : 20)));
            $slice = array_slice($list, ($page - 1) * $limit, $limit);
            return new WP_REST_Response(array(
                'success' => true,
                'items' => $slice,
                'pagination' => array('page' => $page, 'limit' => $limit, 'total' => count($list)),
                'categories' => array(),
            ), 200);
        },
    ));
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

if (!function_exists('gotek_zago_render_admin_page')) {
    function gotek_zago_render_admin_page() {
        if (!current_user_can('manage_options')) {
            return;
        }
        if (isset($_POST['gotek_zago_save']) && check_admin_referer('gotek_zago_settings')) {
            update_option('gotek_zago_node_fallback_url', esc_url_raw(trim(isset($_POST['node_fallback_url']) ? $_POST['node_fallback_url'] : '')));
            update_option('gotek_zago_push_webhook_url', esc_url_raw(trim(isset($_POST['push_webhook_url']) ? $_POST['push_webhook_url'] : '')));
            update_option('gotek_zago_lark_webhook', esc_url_raw(trim(isset($_POST['lark_webhook']) ? $_POST['lark_webhook'] : '')));
            flush_rewrite_rules();
            echo '<div class="updated"><p>Đã lưu cấu hình GoTek Zago API v1.2.1 &amp; làm mới đường dẫn thành công!</p></div>';
        }
        $nodeUrl = get_option('gotek_zago_node_fallback_url', '');
        $pushUrl = get_option('gotek_zago_push_webhook_url', '');
        $larkUrl = get_option('gotek_zago_lark_webhook', '');
        $tracked = get_option('gotek_zago_tracking_pages', array());
        $leads = get_option('gotek_zago_inbound_leads', array());
        if (!is_array($tracked)) {
            $tracked = array();
        }
        if (!is_array($leads)) {
            $leads = array();
        }
        ?>
        <div class="wrap">
            <h1>GoTek Zago Care API v1.2.1 (gotek.asia)</h1>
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
                            <p class="description">Tuỳ chọn: Nếu để trống, Zago Care vẫn tự kéo lead mới mỗi 30 giây qua <code>/wp-json/zago/v1/leads/pending</code>.</p>
                        </td>
                    </tr>
                    <tr>
                        <th>Lark Webhook nhận báo cáo</th>
                        <td>
                            <input type="url" name="lark_webhook" value="<?php echo esc_attr($larkUrl); ?>" class="regular-text" placeholder="https://open.larksuite.com/open-apis/bot/v2/hook/..." />
                        </td>
                    </tr>
                </table>
                <p><button type="submit" name="gotek_zago_save" class="button button-primary">Lưu cấu hình &amp; Làm mới API</button></p>
            </form>

            <h2>Khách hàng đăng ký từ Form Website gần nhất (<?php echo count($leads); ?>)</h2>
            <p class="description">Plugin tự động bắt Contact Form 7, Elementor Pro Form hoặc POST JSON về <code><?php echo esc_html(home_url('/wp-json/zago/v1/leads/submit')); ?></code>.</p>
            <table class="widefat striped" style="margin-bottom:20px;">
                <thead><tr><th>Thời gian</th><th>Khách hàng</th><th>SĐT</th><th>Dịch vụ</th><th>Trạng thái Zalo</th></tr></thead>
                <tbody>
                    <?php if (empty($leads)) { ?>
                        <tr><td colspan="5">Chưa có khách đăng ký từ Form Website.</td></tr>
                    <?php } else { foreach (array_slice($leads, 0, 20) as $l) { ?>
                        <tr>
                            <td><?php echo esc_html(isset($l['createdAt']) ? $l['createdAt'] : ''); ?></td>
                            <td><strong><?php echo esc_html(isset($l['name']) ? $l['name'] : ''); ?></strong></td>
                            <td><code><?php echo esc_html(isset($l['phone']) ? $l['phone'] : ''); ?></code></td>
                            <td><?php echo esc_html(isset($l['service']) ? $l['service'] : ''); ?></td>
                            <td><code><?php echo esc_html(isset($l['status']) ? $l['status'] : 'pending'); ?></code></td>
                        </tr>
                    <?php } } ?>
                </tbody>
            </table>

            <h2>Tài khoản Zago Care đang hoạt động (<?php echo count($tracked); ?>)</h2>
            <table class="widefat striped">
                <thead><tr><th>Page / UID</th><th>Tên máy</th><th>Phiên bản</th><th>Hệ điều hành</th><th>Cập nhật</th></tr></thead>
                <tbody>
                    <?php if (empty($tracked)) { ?>
                        <tr><td colspan="5">Chưa có dữ liệu báo cáo.</td></tr>
                    <?php } else { foreach ($tracked as $row) { ?>
                        <tr>
                            <td><code><?php echo esc_html(isset($row['pageId']) ? $row['pageId'] : ''); ?></code></td>
                            <td><?php echo esc_html(isset($row['hostname']) ? $row['hostname'] : ''); ?></td>
                            <td><?php echo esc_html(isset($row['appVersion']) ? $row['appVersion'] : ''); ?></td>
                            <td><?php echo esc_html(isset($row['os']) ? $row['os'] : ''); ?></td>
                            <td><?php echo esc_html(isset($row['updatedAt']) ? $row['updatedAt'] : ''); ?></td>
                        </tr>
                    <?php } } ?>
                </tbody>
            </table>
        </div>
        <?php
    }
}
