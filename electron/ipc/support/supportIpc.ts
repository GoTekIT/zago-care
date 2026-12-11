import { app, ipcMain } from 'electron';
import * as os from 'os';
import axios from 'axios';
import Logger from '../../../src/utils/Logger';

export const LARK_SUPPORT_WEBHOOK_URL =
  'https://open.larksuite.com/open-apis/bot/v2/hook/9dfd9c8d-6625-4f04-90f4-d96503556a72';

export interface SystemDiagnostics {
  appVersion: string;
  platform: string;
  arch: string;
  archLabel: string;
  osLabel: string;
  osRelease: string;
  cpuModel: string;
  cpuCores: number;
  totalMemoryGB: string;
  freeMemoryGB: string;
  hostname: string;
  electronVersion: string;
  nodeVersion: string;
  locale: string;
  uptimeMinutes: number;
}

export interface SupportReportPayload {
  reporterName: string;
  contact?: string;
  department?: string;
  category: string;
  severity: 'critical' | 'high' | 'medium' | 'low';
  errorCode?: string;
  title: string;
  description: string;
  stepsToReproduce?: string;
  includeLogs?: boolean;
  workspaceMode?: string;
  activeChannels?: string;
  currentView?: string;
}

function getFriendlyOsLabel(): string {
  const platform = process.platform;
  const release = os.release();
  if (platform === 'win32') {
    const build = Number(release.split('.')[2] || 0);
    const winName = build >= 22000 ? 'Windows 11' : 'Windows 10';
    return `${winName} (build ${release})`;
  }
  if (platform === 'darwin') {
    const chip = process.arch === 'arm64' ? 'Apple Silicon (M+)' : 'Intel (x64)';
    return `macOS (Darwin ${release}) — ${chip}`;
  }
  return `Linux (${release})`;
}

function getArchLabel(): string {
  if (process.platform === 'darwin') {
    return process.arch === 'arm64' ? 'Apple Silicon (arm64 / M+)' : 'Intel Mac (x64)';
  }
  return process.arch === 'arm64' ? 'ARM64' : 'x64 (64-bit)';
}

export function collectSystemDiagnostics(): SystemDiagnostics {
  const cpus = os.cpus() || [];
  return {
    appVersion: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    archLabel: getArchLabel(),
    osLabel: getFriendlyOsLabel(),
    osRelease: os.release(),
    cpuModel: cpus[0]?.model?.trim() || 'Unknown CPU',
    cpuCores: cpus.length,
    totalMemoryGB: (os.totalmem() / (1024 ** 3)).toFixed(1),
    freeMemoryGB: (os.freemem() / (1024 ** 3)).toFixed(1),
    hostname: os.hostname(),
    electronVersion: process.versions.electron || '?',
    nodeVersion: process.versions.node || '?',
    locale: app.getLocale() || 'vi',
    uptimeMinutes: Math.max(0, Math.round(process.uptime() / 60)),
  };
}

function redactSensitive(text: string): string {
  return text
    .replace(/```/g, "'''")
    .replace(/(bearer\s+)[A-Za-z0-9._-]+/gi, '$1[REDACTED]')
    .replace(/(cookie|token|password|secret|api[_-]?key)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]');
}

function collectRecentErrorLogs(maxEntries = 25, maxChars = 2200): { errorCount: number; preview: string } {
  const buf = Logger.getBuffer() || [];
  const errorsAndWarns = buf.filter((e) => e.level === 'error' || e.level === 'warn');
  const selected = (errorsAndWarns.length > 0 ? errorsAndWarns : buf).slice(-maxEntries);
  const lines = selected.map((entry) => {
    const t = new Date(entry.ts).toISOString().slice(11, 19);
    return `[${t}][${String(entry.level).toUpperCase()}] ${redactSensitive(String(entry.msg || '')).slice(0, 220)}`;
  });
  let preview = lines.join('\n');
  if (preview.length > maxChars) {
    preview = '...\n' + preview.slice(preview.length - maxChars);
  }
  return {
    errorCount: buf.filter((e) => e.level === 'error').length,
    preview,
  };
}

function generateTicketId(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `ZAGO-${y}${m}${d}-${rand}`;
}

const SEVERITY_META: Record<SupportReportPayload['severity'], { label: string; template: string }> = {
  critical: { label: '🔴 Khẩn cấp (Không làm việc được)', template: 'red' },
  high: { label: '🟠 Cao (Ảnh hưởng trực tiếp)', template: 'orange' },
  medium: { label: '🔵 Trung bình', template: 'blue' },
  low: { label: '⚪ Thấp / Góp ý', template: 'grey' },
};

function buildLarkCard(
  ticketId: string,
  payload: SupportReportPayload,
  diag: SystemDiagnostics,
  logPreview: string,
  sentAtVn: string,
) {
  const sev = SEVERITY_META[payload.severity] || SEVERITY_META.medium;
  const elements: any[] = [
    {
      tag: 'div',
      fields: [
        { is_short: true, text: { tag: 'lark_md', content: `**Mã Ticket:**\n\`${ticketId}\`` } },
        { is_short: true, text: { tag: 'lark_md', content: `**Mức độ:**\n${sev.label}` } },
        { is_short: true, text: { tag: 'lark_md', content: `**Nhân sự gửi:**\n${payload.reporterName || 'Chưa nhập'}${payload.department ? ` (${payload.department})` : ''}` } },
        { is_short: true, text: { tag: 'lark_md', content: `**Liên hệ:**\n${payload.contact || 'Chưa cung cấp'}` } },
        { is_short: true, text: { tag: 'lark_md', content: `**Phân loại:**\n${payload.category || 'Báo lỗi chung'}` } },
        { is_short: true, text: { tag: 'lark_md', content: `**Mã lỗi:**\n\`${payload.errorCode?.trim() || 'Không có'}\`` } },
      ],
    },
    { tag: 'hr' },
    {
      tag: 'div',
      text: {
        tag: 'lark_md',
        content:
          `**📌 Tiêu đề:** ${payload.title}\n\n` +
          `**📝 Chi tiết lỗi / yêu cầu:**\n${payload.description}` +
          (payload.stepsToReproduce?.trim()
            ? `\n\n**🔁 Các bước tái hiện:**\n${payload.stepsToReproduce.trim()}`
            : ''),
      },
    },
    { tag: 'hr' },
    {
      tag: 'div',
      text: {
        tag: 'lark_md',
        content:
          `**💻 Thông tin máy & hệ thống (tự động thu thập):**\n` +
          `• **Phiên bản:** Zago Care \`v${diag.appVersion}\` (Electron ${diag.electronVersion} / Node ${diag.nodeVersion})\n` +
          `• **Hệ điều hành:** ${diag.osLabel}\n` +
          `• **Kiến trúc:** ${diag.archLabel}\n` +
          `• **CPU / RAM:** ${diag.cpuModel} (${diag.cpuCores} cores) · RAM trống ${diag.freeMemoryGB}/${diag.totalMemoryGB} GB\n` +
          `• **Máy / Chế độ:** \`${diag.hostname}\` · ${payload.workspaceMode || 'Standalone'} · Trang: \`${payload.currentView || '?'}\`\n` +
          (payload.activeChannels ? `• **Kênh đang dùng:** ${payload.activeChannels}\n` : '') +
          `• **Thời gian chạy app:** ${diag.uptimeMinutes} phút`,
      },
    },
  ];

  if (payload.includeLogs && logPreview.trim()) {
    elements.push(
      { tag: 'hr' },
      {
        tag: 'div',
        text: {
          tag: 'lark_md',
          content: `**📋 Nhật ký lỗi gần nhất (đã tự động ẩn token/mật khẩu):**\n\`\`\`\n${logPreview}\n\`\`\``,
        },
      },
    );
  }

  elements.push({
    tag: 'note',
    elements: [
      {
        tag: 'plain_text',
        content: `Zago Care Support Bot · Go Media Vietnam · ${sentAtVn}`,
      },
    ],
  });

  return {
    msg_type: 'interactive',
    card: {
      config: { wide_screen_mode: true },
      header: {
        template: sev.template,
        title: {
          tag: 'plain_text',
          content: `🛠️ [Zago Care v${diag.appVersion}] ${ticketId} — ${payload.title.slice(0, 70)}`,
        },
      },
      elements,
    },
  };
}

export function registerSupportIpc(): void {
  ipcMain.handle('support:getDiagnostics', async () => {
    const system = collectSystemDiagnostics();
    const { errorCount, preview } = collectRecentErrorLogs(20, 1500);
    return {
      success: true,
      system,
      recentErrorCount: errorCount,
      recentLogsPreview: preview,
    };
  });

  ipcMain.handle('support:submitLarkReport', async (_event, rawPayload: SupportReportPayload) => {
    try {
      const title = String(rawPayload?.title || '').trim();
      const description = String(rawPayload?.description || '').trim();
      if (!title && !description) {
        return { success: false, error: 'Vui lòng nhập tiêu đề hoặc mô tả chi tiết lỗi.' };
      }

      const payload: SupportReportPayload = {
        reporterName: String(rawPayload?.reporterName || '').trim() || 'Nhân sự Zago Care',
        contact: String(rawPayload?.contact || '').trim(),
        department: String(rawPayload?.department || '').trim(),
        category: String(rawPayload?.category || 'Báo lỗi phần mềm').trim(),
        severity: rawPayload?.severity || 'medium',
        errorCode: String(rawPayload?.errorCode || '').trim(),
        title: title || description.slice(0, 80),
        description: description || title,
        stepsToReproduce: String(rawPayload?.stepsToReproduce || '').trim(),
        includeLogs: rawPayload?.includeLogs !== false,
        workspaceMode: String(rawPayload?.workspaceMode || '').trim(),
        activeChannels: String(rawPayload?.activeChannels || '').trim(),
        currentView: String(rawPayload?.currentView || '').trim(),
      };

      const ticketId = generateTicketId();
      const diag = collectSystemDiagnostics();
      const { preview } = payload.includeLogs ? collectRecentErrorLogs(25, 2200) : { preview: '' };
      const sentAtVn = new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });

      const larkCard = buildLarkCard(ticketId, payload, diag, preview, sentAtVn);
      const res = await axios.post(LARK_SUPPORT_WEBHOOK_URL, larkCard, {
        headers: { 'Content-Type': 'application/json' },
        timeout: 15_000,
      });

      const ok = res.status >= 200 && res.status < 300 && (res.data?.code === 0 || res.data?.StatusCode === 0 || res.data?.ok === true);
      if (!ok) {
        const msg = res.data?.msg || res.data?.StatusMessage || `HTTP ${res.status}`;
        Logger.error(`[Support] Lark webhook rejected report ${ticketId}: ${msg}`);
        return { success: false, error: `Lark từ chối yêu cầu: ${msg}` };
      }

      Logger.info(`[Support] Submitted Lark support ticket ${ticketId}`);
      return { success: true, ticketId, sentAt: sentAtVn };
    } catch (err: any) {
      const msg = err?.response?.data?.msg || err?.message || 'Không thể kết nối Lark Webhook';
      Logger.error(`[Support] Failed to send Lark report: ${msg}`);
      return { success: false, error: msg };
    }
  });
}
