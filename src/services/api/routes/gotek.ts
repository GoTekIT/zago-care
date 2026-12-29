/**
 * GoTek Website Form Inbound Webhook route:
 *   POST /api/v1/webhooks/gotek-lead
 * Receives leads directly from https://gotek.asia (WordPress plugin / Elementor / CF7 / WPForms / custom form)
 * and triggers instant 30-second Zalo auto-greeting + Kanban Pipeline + Follow-up + Lark alert.
 */
import { route, RouteDef } from '../types';
import GotekLeadWebhookService from '../../crm/GotekLeadWebhookService';
import { tr } from '../../../shared/i18n';

export function gotekRoutes(): RouteDef[] {
    return [
        route({
            method: 'POST',
            path: '/webhooks/gotek-lead',
            scope: null,
            tags: ['GoTek'],
            operationId: 'receiveGotekWebsiteLead',
            summary: tr('Nhận khách hàng từ Form Website gotek.asia và tự nhắn Zalo trong 30 giây'),
            description: tr('Xác thực qua header x-api-key hoặc secret trong body. Khớp với cấu hình GoTek Lead Webhook trong Zago Care.'),
            handler: async (ctx) => {
                const svc = GotekLeadWebhookService.getInstance();
                const cfg = svc.getConfig();
                const body = (ctx.body && typeof ctx.body === 'object' ? ctx.body : {}) as Record<string, any>;
                const ctxAny = ctx as any;
                const headers = (ctxAny.rawReq?.headers || ctxAny.req?.headers || ctxAny.headers || {}) as Record<string, any>;
                const headerKey = String(headers['x-api-key'] || headers['x-gotek-key'] || body.secret || '').trim();
                if (cfg.webhookSecret && headerKey !== cfg.webhookSecret) {
                    return { success: false, error: 'Unauthorized: sai x-api-key' };
                }

                const name = String(body.name || body.full_name || body.your_name || body.fullname || '').trim();
                const phone = String(body.phone || body.tel || body.your_phone || body.sdt || body.mobile || '').trim();
                const email = String(body.email || body.your_email || '').trim();
                const service = String(body.service || body.subject || body.product || body.interest || 'dịch vụ GoTek').trim();
                const message = String(body.message || body.note || body.your_message || body.content || '').trim();
                const sourceUrl = String(body.sourceUrl || body.source_url || body.page_url || 'https://gotek.asia').trim();
                const externalId = String(body.externalId || body.id || '').trim();

                return await svc.handleIncomingLead({
                    externalId: externalId || undefined,
                    name,
                    phone,
                    email,
                    service,
                    message,
                    sourceUrl,
                });
            },
        }),
    ];
}
