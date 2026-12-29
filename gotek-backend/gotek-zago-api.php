<?php
/**
 * Plugin Name: GoTek Zago Care API
 * Description: Cung cấp API Tracking & Shared Groups cho phần mềm Zago Care tại https://gotek.asia/api/*
 * Version: 1.0.0
 * Author: GoTek Vietnam
 */

if (!defined('ABSPATH')) exit;

define('GOTEK_ZAGO_API_KEY', 'fb7457b7a39bdc9e742f08b657a8059a5e6a8fda6e32bfe0bfecf37eadf519eb');

add_action('rest_api_init', function () {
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
                    'lastTrackedAt' => sanitize_text_field($p['lastTrackedAt'] ?? $now),
                    'updatedAt' => $now,
                ];
                $upserted++;
            }
            update_option('gotek_zago_tracking_pages', $store, false);
            return new WP_REST_Response(['success' => true, 'message' => 'OK', 'upserted' => $upserted], 200);
        },
    ]);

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
            return new WP_REST_Response(['success' => true, 'share_id' => $share_id, 'status' => 'approved', 'message' => 'OK'], 200);
        },
    ]);

    register_rest_route('zago/v1', '/shared-groups/list', [
        'methods' => 'GET',
        'permission_callback' => '__return_true',
        'callback' => function (WP_REST_Request $req) {
            $list = get_option('gotek_zago_shared_groups', []);
            if (!is_array($list)) $list = [];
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
