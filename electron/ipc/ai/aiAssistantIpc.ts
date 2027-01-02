import { ipcMain } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import AIAssistantService from '../../../src/services/ai/AIAssistantService';
import KnowledgeRagService from '../../../src/services/ai/KnowledgeRagService';
import AIWebLoginService, { type WebAIProvider } from '../../../src/services/ai/AIWebLoginService';
import AICliService from '../../../src/services/ai/AICliService';
import AIActivityService from '../../../src/services/ai/AIActivityService';
import AIOAuthService from '../../../src/services/ai/AIOAuthService';
import AILearningService from '../../../src/services/ai/AILearningService';
import AIFollowupService, { CARE_GOAL_META, DEFAULT_FOLLOWUP_DAYS, type FollowupCareGoal } from '../../../src/services/ai/AIFollowupService';
import { AI_LOOP, AI_SHARED_USE_DISABLED, PluginAiError, getPluginAiBridge, requirePluginAiProvider } from '../../../src/services/ai/pluginAiBridge';
import DatabaseService from '../../../src/services/database/DatabaseService';
import EventBroadcaster from '../../../src/services/event/EventBroadcaster';
import WorkspaceManager from '../../../src/utils/app/WorkspaceManager';
import { proxyToBossWithResult, uploadEmployeeMedia } from '../network/proxyHelper';
import Logger from '../../../src/utils/Logger';
import { tr } from '../../../src/shared/i18n';
import { isPluginAiErrorCode, type AiOriginFeature, type AiRequestOrigin } from '../../../src/shared/ai/pluginAiProvider';


function isEmployeeMode(): boolean {
    try {
        const activeWs = WorkspaceManager.getInstance().getActiveWorkspace();
        if (activeWs?.type === 'remote') return true;
    } catch {}
    return false;
}

const ORIGIN_FEATURES = new Set<string>(['suggestions', 'chat', 'workflow', 'plugin', 'employee', 'api', 'test']);
/** Features the shared-use guard restricts: any caller may narrow itself to one of them. */
const RESTRICTED_FEATURES = new Set<string>(['employee', 'api']);

/**
 * Caller kind from the IPC event. Main-process code builds the event, so unlike the payload an API client or an
 * employee cannot forge it: event = null is Boss running an employee's command (HttpRelayService), `fromApi` is an
 * API key or a plugin (IpcInvoker). null = the app UI or an internal system call.
 */
function callerOrigin(event: any): { feature: AiOriginFeature; callerPluginId?: string } | null {
  if (!event) return { feature: 'employee' };
  if (!event.fromApi) return null;
  const principal = String(event.apiPrincipalId || '');
  if (principal.startsWith('plugin:')) return { feature: 'plugin', callerPluginId: principal.slice('plugin:'.length) };
  if (principal.startsWith('employee:')) return { feature: 'employee' };
  return principal === 'system:system' ? null : { feature: 'api' };
}

/**
 * Origin of an AI call made over IPC (undefined = the service default for the method). The payload `origin` may add
 * details; API, plugin and relayed employee calls keep their own feature unless they name a restricted one.
 */
function ipcOrigin(event: any, requested: any, defaultFeature: AiOriginFeature): AiRequestOrigin | undefined {
  const given = requested && typeof requested === 'object' ? requested : {};
  const details: Partial<AiRequestOrigin> = {};
  for (const key of ['workflowId', 'runId', 'accountId', 'threadId'] as const) {
    if (typeof given[key] === 'string' && given[key]) details[key] = given[key];
  }
  const named: AiOriginFeature | undefined = ORIGIN_FEATURES.has(given.feature) ? given.feature : undefined;
  const caller = callerOrigin(event);
  if (!caller) return named || Object.keys(details).length ? { ...details, feature: named || defaultFeature } : undefined;
  const feature = named && (named === caller.feature || RESTRICTED_FEATURES.has(named)) ? named : caller.feature;
  return { ...details, feature, ...(caller.callerPluginId ? { callerPluginId: caller.callerPluginId } : {}) };
}

/**
 * `code` of an AI refusal or plugin error, kept in the IPC result so API routes can map it
 * (AI_SHARED_USE_DISABLED → 403, AI_LOOP → 409).
 */
function aiErrorCode(e: any): { code?: string } {
  const code = e?.code;
  return code === AI_SHARED_USE_DISABLED || code === AI_LOOP || isPluginAiErrorCode(code) ? { code } : {};
}

/** Provider behind `plugin://<pluginId>/<providerId>` on this machine; an employee workspace has none (its AI runs on Boss). */
function localPluginProvider(ref: unknown) {
  if (isEmployeeMode()) throw new PluginAiError('AI_UNAVAILABLE', tr('Ứng dụng AI chỉ dùng được trên máy Boss'));
  return requirePluginAiProvider(typeof ref === 'string' ? ref : '');
}

/** Max size of a knowledge file an employee uploads to Boss (only text up to 100k characters is used; a large file only wastes bandwidth). */
const AI_FILE_MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

// Employee: every ai:* command runs on Boss via proxyToBossWithResult (proxyHelper) and returns Boss's REAL result.
// Write commands used to be sent fire-and-forget and return { success: true } at once → the UI reported success even when Boss refused
// (missing ai_assistant module permission, invalid file…), with no new assistant id.

export function registerAIAssistantIpc(): void {

  // ─── List all assistants ──────────────────────────────────────────────────
  ipcMain.handle('ai:listAssistants', async () => {
    try {
            if (isEmployeeMode()) return await proxyToBossWithResult('ai:listAssistants', {});

      const assistants = AIAssistantService.getInstance().listAssistants();
      // Mask API keys for renderer
      const masked = assistants.map(a => ({ ...a, apiKey: a.apiKey ? '***' : '' }));
      return { success: true, assistants: masked };
    } catch (e: any) {
      Logger.error(`[AIAssistantIpc] listAssistants: ${e.message}`);
      return { success: false, error: e.message, assistants: [] };
    }
  });

  // ─── Get single assistant ──────────────────────────────────────────────────
  ipcMain.handle('ai:getAssistant', async (_e, { id }: { id: string }) => {
    try {
            if (isEmployeeMode()) return await proxyToBossWithResult('ai:getAssistant', { id });

      const assistant = AIAssistantService.getInstance().getAssistant(id);
      if (!assistant) return { success: false, error: tr('Không tìm thấy trợ lý AI') };
      return { success: true, assistant: { ...assistant, apiKey: assistant.apiKey ? '***' : '' } };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  // ─── Get default assistant ────────────────────────────────────────────────
  ipcMain.handle('ai:getDefault', async () => {
    try {
            if (isEmployeeMode()) return await proxyToBossWithResult('ai:getDefault', {});

      const assistant = AIAssistantService.getInstance().getDefaultAssistant();
      if (!assistant) return { success: true, assistant: null };
      return { success: true, assistant: { ...assistant, apiKey: '***' } };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  // ─── Save (create/update) ─────────────────────────────────────────────────
  ipcMain.handle('ai:saveAssistant', async (_e, { assistant }: { assistant: any }) => {
    try {
            if (isEmployeeMode()) return await proxyToBossWithResult('ai:saveAssistant', { assistant });
      // If apiKey is '***', preserve existing key (handled in service via ON CONFLICT)
      const pinnedLen = assistant?.pinnedProductsJson?.length || 0;
      Logger.info(`[AIAssistantIpc] saveAssistant: id=${assistant?.id}, posIntegrationId=${assistant?.posIntegrationId}, pinnedProductsJson.length=${pinnedLen}`);
      const id = AIAssistantService.getInstance().saveAssistant(assistant);
      return { success: true, id };
    } catch (e: any) {
      Logger.error(`[AIAssistantIpc] saveAssistant: ${e.message}`);
      return { success: false, error: e.message };
    }
  });

  // ─── Delete ───────────────────────────────────────────────────────────────
  ipcMain.handle('ai:deleteAssistant', async (_e, { id }: { id: string }) => {
    try {
            if (isEmployeeMode()) return await proxyToBossWithResult('ai:deleteAssistant', { id });
      AIAssistantService.getInstance().deleteAssistant(id);
      return { success: true };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  // ─── Test connection ──────────────────────────────────────────────────────
  ipcMain.handle('ai:testAssistant', async (_e, { id, origin }: { id: string; origin?: AiRequestOrigin }) => {
    try {
            if (isEmployeeMode()) return await proxyToBossWithResult('ai:testAssistant', { id });
      return await AIAssistantService.getInstance().testConnection(id, ipcOrigin(_e, origin, 'test'));
    } catch (e: any) {
      return { success: false, message: e.message };
    }
  });

  // ─── Get files ────────────────────────────────────────────────────────────
  ipcMain.handle('ai:getFiles', async (_e, { assistantId }: { assistantId: string }) => {
    try {
            if (isEmployeeMode()) return await proxyToBossWithResult('ai:getFiles', { assistantId });

      const files = AIAssistantService.getInstance().getFiles(assistantId);
      return { success: true, files };
    } catch (e: any) {
      return { success: false, error: e.message, files: [] };
    }
  });

  // ─── Upload file (read text content) ──────────────────────────────────────
  // Employee: the file is on the employee's machine → upload it to Boss's media folder first (uploadEmployeeMedia: path
  // valid under the proxy file policy), then Boss runs this same handler with the Boss path (reads the text content,
  // saves the record) and returns the real result. Before, it required a wrong path ('../services/…' does not exist) → it always fell through to
  // the proxy with the employee machine's path (Boss rejected it with PATH_FORBIDDEN) while the UI showed "Đã tải file lên" (file uploaded).
  // The copy on Boss (media/<account>/…) is kept: it is the record's file_path, just as a record created on Boss points to the original file;
  // it is not deleted automatically because it is in the same folder as the chat media.
  ipcMain.handle('ai:uploadFile', async (_e, { assistantId, filePath: fp, fileName: requestedName }: { assistantId: string; filePath: string; fileName?: string }) => {
    try {
      if (!fp || !fs.existsSync(fp)) return { success: false, error: tr('File không tồn tại') };
      const stat = fs.statSync(fp);

      if (isEmployeeMode()) {
        if (stat.size > AI_FILE_MAX_UPLOAD_BYTES) {
          return { success: false, error: tr('File kiến thức tối đa {{v1}} MB', { v1: Math.round(AI_FILE_MAX_UPLOAD_BYTES / 1024 / 1024) }) };
        }
        let bossPath = '';
        try {
          [bossPath] = await uploadEmployeeMedia([fp]);
        } catch (err: any) {
          return { success: false, error: err?.message || tr('Không tải được file lên Boss') };
        }
        if (!bossPath || bossPath === fp) return { success: false, error: tr('Không tải được file lên Boss') };
        return await proxyToBossWithResult('ai:uploadFile', { assistantId, filePath: bossPath, fileName: path.basename(fp) });
      }

      if (!assistantId || !AIAssistantService.getInstance().getAssistant(assistantId)) {
        return { success: false, error: tr('Không tìm thấy trợ lý AI') };
      }
      // Display name: the original name on the employee's machine (the upload on Boss may become "tên (1).txt")
      const fileName = (typeof requestedName === 'string' && path.basename(requestedName).trim()) || path.basename(fp);
      const ext = path.extname(fp).toLowerCase();

      // Boss: read the local file (Boss's path: a file picked on Boss or the file an employee just uploaded)
      let contentText = '';
      const textExts = ['.txt', '.md', '.csv', '.json', '.html', '.xml', '.log', '.yml', '.yaml'];
      if (textExts.includes(ext)) {
        contentText = fs.readFileSync(fp, 'utf-8').substring(0, 100000);
      }

      const id = AIAssistantService.getInstance().addFile(assistantId, fileName, fp, stat.size, contentText);
      return { success: true, id, fileName, fileSize: stat.size, hasContent: !!contentText };
    } catch (e: any) {
      Logger.error(`[AIAssistantIpc] uploadFile: ${e.message}`);
      return { success: false, error: e.message };
    }
  });

  // ─── Remove file ──────────────────────────────────────────────────────────
  ipcMain.handle('ai:removeFile', async (_e, { fileId }: { fileId: number }) => {
    try {
            if (isEmployeeMode()) return await proxyToBossWithResult('ai:removeFile', { fileId });
      AIAssistantService.getInstance().removeFile(fileId);
      return { success: true };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  // ─── Get suggestions (for chat input) ─────────────────────────────────────
  // count: number of sentences (1..5), matches the compose box setting "Số câu gợi ý" (suggested sentence count); missing = 5 (API, old employee builds)
  ipcMain.handle('ai:suggest', async (_e, { assistantId, chatHistory, count, origin }: { assistantId: string; chatHistory: any[]; count?: number; origin?: AiRequestOrigin }) => {
    try {
      // Employee mode: proxy through the Boss REST API so that Boss calls the AI
      if (isEmployeeMode()) {
        try {
          const { default: WorkspaceManager } = require('../../../src/utils/app/WorkspaceManager');
          const ws = WorkspaceManager.getInstance().getActiveWorkspace();
          if (ws?.bossUrl && ws?.token) {
            const baseUrl = ws.bossUrl.replace(/\/+$/, '');
            const res = await fetch(`${baseUrl}/api/command/ai/suggest`, {
              method: 'POST',
              headers: { 'Authorization': `Bearer ${ws.token}`, 'Content-Type': 'application/json' },
              body: JSON.stringify({ assistantId, chatHistory, count }),
              signal: AbortSignal.timeout(60000),
            });
            const json: any = await res.json();
            if (json?.success) return { success: true, suggestions: json.suggestions || [] };
            return { success: false, error: json?.error || tr('AI suggest thất bại'), suggestions: [] };
          }
        } catch {}
        return { success: false, error: tr('Không kết nối tới Boss'), suggestions: [] };
      }

      const suggestions = await AIAssistantService.getInstance().getSuggestions(assistantId, chatHistory, count, ipcOrigin(_e, origin, 'suggestions'));
      return { success: true, suggestions };
    } catch (e: any) {
      const status = e.response?.status;
      const errData = e.response?.data;
      Logger.error(`[AIAssistantIpc] suggest: status=${status}, message=${e.message}, responseData=${JSON.stringify(errData)?.substring(0, 500)}`);
      return { success: false, error: e.message, ...aiErrorCode(e), suggestions: [] };
    }
  });

  // ─── Direct chat ──────────────────────────────────────────────────────────
  ipcMain.handle('ai:chat', async (_e, { assistantId, messages, structured, maxTokens, rawSystem, temperature, origin }: { assistantId: string; messages: any[]; structured?: boolean; maxTokens?: number; rawSystem?: boolean; temperature?: number; origin?: AiRequestOrigin }) => {
    try {
      // Employee mode: proxy through the Boss REST API so that Boss calls the AI
      if (isEmployeeMode()) {
        try {
          const { default: WorkspaceManager } = require('../../../src/utils/app/WorkspaceManager');
          const ws = WorkspaceManager.getInstance().getActiveWorkspace();
          if (ws?.bossUrl && ws?.token) {
            const baseUrl = ws.bossUrl.replace(/\/+$/, '');
            const res = await fetch(`${baseUrl}/api/command/ai/chat`, {
              method: 'POST',
              headers: { 'Authorization': `Bearer ${ws.token}`, 'Content-Type': 'application/json' },
              body: JSON.stringify({ assistantId, messages, structured, maxTokens, rawSystem, temperature }),
              signal: AbortSignal.timeout(120000),
            });
            const json: any = await res.json();
            if (json?.success) return { success: true, result: json.result, totalTokens: json.totalTokens, promptTokens: json.promptTokens, completionTokens: json.completionTokens };
            return { success: false, error: json?.error || tr('AI chat thất bại') };
          }
        } catch {}
        return { success: false, error: tr('Không kết nối tới Boss') };
      }

      Logger.info(`[AIAssistantIpc] chat: assistantId=${assistantId}, messagesCount=${messages?.length}, structured=${!!structured}, maxTokens=${maxTokens ?? 'default'}, rawSystem=${!!rawSystem}`);
      const requestOrigin = ipcOrigin(_e, origin, 'chat');
      const result = rawSystem
        ? await AIAssistantService.getInstance().chatRaw(assistantId, messages, { maxTokens, temperature }, requestOrigin)
        : await AIAssistantService.getInstance().chat(assistantId, messages, !!structured, maxTokens, requestOrigin);
      return { success: true, ...result };
    } catch (e: any) {
      const status = e.response?.status;
      const errData = e.response?.data;
      Logger.error(`[AIAssistantIpc] chat: status=${status}, message=${e.message}, responseData=${JSON.stringify(errData)?.substring(0, 500)}`);
      return { success: false, error: e.message, ...aiErrorCode(e) };
    }
  });

  // ─── Plugin AI providers (assistants on the "ứng dụng" platform) ────────────
  // Providers run on THIS machine's plugin platform. An employee workspace runs its assistants on Boss, so it lists none.
  ipcMain.handle('ai:pluginProviders', async () => {
    try {
      if (isEmployeeMode()) return { success: true, providers: [] };
      return { success: true, providers: getPluginAiBridge()?.providers() ?? [] };
    } catch (e: any) {
      return { success: false, error: e.message, providers: [] };
    }
  });

  ipcMain.handle('ai:pluginStatus', async (_e, params?: { ref?: string }) => {
    try {
      const { bridge, pluginId, providerId } = localPluginProvider(params?.ref);
      return { success: true, status: await bridge.status(pluginId, providerId) };
    } catch (e: any) {
      return { success: false, error: e.message, ...aiErrorCode(e) };
    }
  });

  ipcMain.handle('ai:pluginModels', async (_e, params?: { ref?: string }) => {
    try {
      const { bridge, pluginId, providerId } = localPluginProvider(params?.ref);
      return { success: true, models: await bridge.models(pluginId, providerId) };
    } catch (e: any) {
      return { success: false, error: e.message, ...aiErrorCode(e), models: [] };
    }
  });

  // ─── Per-account assistant assignment ──────────────────────────────────────
  ipcMain.handle('ai:getAccountAssistant', async (_e, { zaloId, role }: { zaloId: string; role: 'suggestion' | 'panel' }) => {
    try {
            if (isEmployeeMode()) return await proxyToBossWithResult('ai:getAccountAssistant', { zaloId, role });
      const assistant = AIAssistantService.getInstance().getAssistantForAccount(zaloId, role);
      if (!assistant) return { success: true, assistant: null };
      return { success: true, assistant: { ...assistant, apiKey: '***' } };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('ai:setAccountAssistant', async (_e, { zaloId, role, assistantId }: { zaloId: string; role: 'suggestion' | 'panel'; assistantId: string | null }) => {
    try {
            if (isEmployeeMode()) return await proxyToBossWithResult('ai:setAccountAssistant', { zaloId, role, assistantId });
      AIAssistantService.getInstance().setAccountAssistant(zaloId, role, assistantId);
      return { success: true };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('ai:getAccountAssistants', async (_e, { zaloId }: { zaloId: string }) => {
    try {
            if (isEmployeeMode()) return await proxyToBossWithResult('ai:getAccountAssistants', { zaloId });
      const assignments = AIAssistantService.getInstance().getAccountAssistants(zaloId);
      return { success: true, ...assignments };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  // ─── Usage logs & reporting ────────────────────────────────────────────────
  ipcMain.handle('ai:getUsageLogs', async (_e, opts: any) => {
    try {
            if (isEmployeeMode()) return await proxyToBossWithResult('ai:getUsageLogs', opts);
      const logs = AIAssistantService.getInstance().getUsageLogs(opts);
      return { success: true, logs };
    } catch (e: any) {
      return { success: false, error: e.message, logs: [] };
    }
  });

  ipcMain.handle('ai:getUsageStats', async (_e, opts: any) => {
    try {
            if (isEmployeeMode()) return await proxyToBossWithResult('ai:getUsageStats', opts);
      const stats = AIAssistantService.getInstance().getUsageStats(opts);
      return { success: true, stats };
    } catch (e: any) {
      return { success: false, error: e.message, stats: [] };
    }
  });

  // ─── AI Conversations (chat history persistence) ──────────────────────────
  ipcMain.handle('ai:getOrCreateConversation', async (_e, { zaloId, threadId, assistantId }: { zaloId: string; threadId: string; assistantId: string }) => {
    try {
      const conv = DatabaseService.getInstance().getOrCreateAIConversation(zaloId, threadId, assistantId);
      return { success: true, conversation: conv };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('ai:getConversationMessages', async (_e, { conversationId }: { conversationId: string }) => {
    try {
      const messages = DatabaseService.getInstance().getAIConversationMessages(conversationId);
      return { success: true, messages };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('ai:addConversationMessage', async (_e, { conversationId, role, content, segmentsJson }: { conversationId: string; role: string; content: string; segmentsJson?: string }) => {
    try {
      DatabaseService.getInstance().addAIConversationMessage(conversationId, role, content, segmentsJson);
      return { success: true };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('ai:getConversations', async (_e, { zaloId, threadId }: { zaloId: string; threadId: string }) => {
    try {
      const conversations = DatabaseService.getInstance().getAIConversations(zaloId, threadId);
      return { success: true, conversations };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('ai:deleteConversation', async (_e, { conversationId }: { conversationId: string }) => {
    try {
      DatabaseService.getInstance().deleteAIConversation(conversationId);
      return { success: true };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  // ─── AI RAG Knowledge Base & Inline Copilot ──────────────────────────────
  ipcMain.handle('ai:knowledge:list', async (_e, opts?: { enabledOnly?: boolean; channel?: string }) => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:knowledge:list', opts || {});
      return { success: true, docs: DatabaseService.getInstance().listAIKnowledgeDocs(Boolean(opts?.enabledOnly), opts?.channel) };
    } catch (e: any) {
      return { success: false, error: e.message, docs: [] };
    }
  });

  ipcMain.handle('ai:knowledge:save', async (_e, doc: any) => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:knowledge:save', doc);
      if (!doc?.title || !String(doc.title).trim()) return { success: false, error: tr('Tiêu đề tài liệu không được để trống') };
      if (!doc?.content || !String(doc.content).trim()) return { success: false, error: tr('Nội dung tài liệu không được để trống') };
      const id = DatabaseService.getInstance().saveAIKnowledgeDoc(doc);
      DatabaseService.getInstance().save();
      return { success: true, id };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('ai:knowledge:delete', async (_e, { id }: { id: number }) => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:knowledge:delete', { id });
      DatabaseService.getInstance().deleteAIKnowledgeDoc(Number(id));
      DatabaseService.getInstance().save();
      return { success: true };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('ai:knowledge:importFile', async (_e, params?: { filePath?: string; category?: string; channel?: string }) => {
    try {
      let targetPath = params?.filePath;
      if (!targetPath) {
        const { dialog } = require('electron');
        const picked = await dialog.showOpenDialog({
          title: 'Chọn tệp tri thức (.txt, .md, .csv, .json)',
          properties: ['openFile'],
          filters: [{ name: 'Tài liệu văn bản', extensions: ['txt', 'md', 'csv', 'json', 'tsv'] }],
        });
        if (picked.canceled || !picked.filePaths?.length) return { success: false, cancelled: true };
        targetPath = picked.filePaths[0];
      }
      if (isEmployeeMode()) {
        // Read on employee machine and send text content via ai:knowledge:save so Boss stores it
        const abs = path.resolve(targetPath);
        const content = fs.readFileSync(abs, 'utf8').trim();
        const ext = path.extname(abs).toLowerCase();
        const title = path.basename(abs, ext);
        return await proxyToBossWithResult('ai:knowledge:save', {
          title,
          category: params?.category || 'imported',
          channel: params?.channel || 'all',
          content: content.slice(0, 120_000),
          tags: ext.replace('.', ''),
          enabled: 1,
        });
      }
      const res = KnowledgeRagService.getInstance().importTextFileToKnowledgeBase(targetPath, params?.category || 'imported', params?.channel || 'all');
      return { success: true, ...res };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('ai:copilot:suggest', async (_e, params: { zaloId: string; threadId: string; assistantId?: string; instruction?: string }) => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:copilot:suggest', params, { timeoutMs: 45_000 });
      return await KnowledgeRagService.getInstance().suggestCopilotReply(params);
    } catch (e: any) {
      return { success: false, error: e.message, drafts: [], sources: [], usedAi: false };
    }
  });

  ipcMain.handle('ai:copilot:analyzeContext', async (_e, params: { zaloId: string; threadId: string; assistantId?: string; allowWebAi?: boolean }) => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:copilot:analyzeContext', params, { timeoutMs: 45_000 });
      return await KnowledgeRagService.getInstance().analyzeConversationContext(params);
    } catch (e: any) {
      return {
        success: false,
        intent: '',
        stage: '',
        sentiment: 'neutral',
        sentimentLabel: '',
        summary: '',
        staffAdvice: '',
        suggestedLabel: '',
        drafts: [],
        sources: [],
        customerQuestion: '',
        usedAi: false,
        error: e?.message || String(e),
      };
    }
  });

  // ─── AI Web Account Login (Claude / ChatGPT / Gemini — no API key) ────────
  ipcMain.handle('ai:web:listSessions', async () => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:web:listSessions', {});
      const sessions = await AIWebLoginService.getInstance().listSessions();
      return { success: true, sessions };
    } catch (e: any) {
      return { success: false, error: e.message, sessions: [] };
    }
  });

  ipcMain.handle('ai:web:openLogin', async (_e, { provider }: { provider: WebAIProvider }) => {
    try {
      if (isEmployeeMode()) return { success: false, error: tr('Đăng nhập tài khoản AI chỉ thực hiện trên máy chủ') };
      return await AIWebLoginService.getInstance().openLoginWindow(provider);
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('ai:web:detectModels', async (_e, { provider }: { provider: WebAIProvider }) => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:web:detectModels', { provider }, { timeoutMs: 30_000 });
      const session = await AIWebLoginService.getInstance().refreshSessionStatus(provider);
      return { success: true, session };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('ai:web:setModel', async (_e, { provider, modelId }: { provider: WebAIProvider; modelId: string }) => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:web:setModel', { provider, modelId });
      const session = AIWebLoginService.getInstance().setSelectedModel(provider, modelId);
      return { success: true, session };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('ai:web:logout', async (_e, { provider }: { provider: WebAIProvider }) => {
    try {
      if (isEmployeeMode()) return { success: false, error: tr('Đăng xuất tài khoản AI chỉ thực hiện trên máy chủ') };
      const session = await AIWebLoginService.getInstance().logout(provider);
      return { success: true, session };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('ai:web:syncAssistant', async (_e, { provider, modelId, setAsDefault }: { provider: WebAIProvider; modelId?: string; setAsDefault?: boolean }) => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:web:syncAssistant', { provider, modelId, setAsDefault });
      return AIWebLoginService.getInstance().createOrSyncAssistant(provider, modelId, Boolean(setAsDefault));
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('ai:web:test', async (_e, { provider }: { provider: WebAIProvider }) => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:web:test', { provider }, { timeoutMs: 65_000 });
      return await AIWebLoginService.getInstance().testWebSession(provider);
    } catch (e: any) {
      return { success: false, latencyMs: 0, model: '', error: e?.message || String(e) };
    }
  });

  ipcMain.handle('ai:web:importCookies', async (_e, { provider, rawCookies }: { provider: WebAIProvider; rawCookies: string }) => {
    try {
      if (isEmployeeMode()) return { success: false, importedCount: 0, error: tr('Nhập cookie tài khoản AI chỉ thực hiện trên máy chủ') };
      return await AIWebLoginService.getInstance().importSessionCookies(provider, rawCookies);
    } catch (e: any) {
      return { success: false, importedCount: 0, error: e?.message || String(e) };
    }
  });

  ipcMain.handle('ai:web:openExternal', async (_e, { provider }: { provider: WebAIProvider }) => {
    try {
      return await AIWebLoginService.getInstance().openExternalBrowserLogin(provider);
    } catch (e: any) {
      return { success: false, error: e?.message || String(e) };
    }
  });

  ipcMain.handle('ai:web:quickClipboard', async (_e, { provider }: { provider: WebAIProvider }) => {
    try {
      if (isEmployeeMode()) return { success: false, importedCount: 0, error: tr('Đăng nhập nhanh tài khoản AI chỉ thực hiện trên máy chủ') };
      return await AIWebLoginService.getInstance().quickImportFromClipboard(provider);
    } catch (e: any) {
      return { success: false, importedCount: 0, error: e?.message || String(e) };
    }
  });

  ipcMain.handle('ai:web:syncFromPartition', async (_e, { provider }: { provider: WebAIProvider }) => {
    try {
      if (isEmployeeMode()) return { success: false, loggedIn: false, error: tr('Chỉ thực hiện trên máy chủ') };
      return await AIWebLoginService.getInstance().syncFromPartition(provider);
    } catch (e: any) {
      return { success: false, loggedIn: false, error: e?.message || String(e) };
    }
  });

  // ─── Continuous Operational AI Learning ───────────────────────────────────
  ipcMain.handle('ai:learning:list', async (_e, opts?: { approvedOnly?: boolean; channel?: string; limit?: number }) => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:learning:list', opts || {});
      return {
        success: true,
        memories: DatabaseService.getInstance().listAILearnedMemories(opts),
        stats: AILearningService.getInstance().getLearningStats(opts?.channel),
      };
    } catch (e: any) {
      return { success: false, error: e.message, memories: [], stats: null };
    }
  });

  ipcMain.handle('ai:learning:save', async (_e, mem: any) => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:learning:save', mem);
      const id = DatabaseService.getInstance().saveAILearnedMemory(mem);
      DatabaseService.getInstance().save();
      return { success: true, id };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('ai:learning:delete', async (_e, { id }: { id: number }) => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:learning:delete', { id });
      DatabaseService.getInstance().deleteAILearnedMemory(Number(id));
      DatabaseService.getInstance().save();
      return { success: true };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('ai:learning:setAutoLearn', async (_e, { enabled }: { enabled: boolean }) => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:learning:setAutoLearn', { enabled });
      return { success: true, enabled: AILearningService.getInstance().setAutoLearnEnabled(Boolean(enabled)) };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('ai:learning:trainNow', async (_e, params?: { channel?: 'all' | 'zalo' | 'facebook' | 'telegram' }) => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:learning:trainNow', params || {}, { timeoutMs: 45_000 });
      return await AILearningService.getInstance().runSilentTrainingCycle(true, params?.channel);
    } catch (e: any) {
      return { success: false, scannedThreads: 0, learnedCount: 0, error: e?.message || String(e) };
    }
  });

  ipcMain.handle('ai:learning:resetTraining', async (_e, params?: { channel?: string }) => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:learning:resetTraining', params || {});
      const db = DatabaseService.getInstance();
      db.resetAITrainingForChannel(params?.channel);
      db.save();
      const stats = AILearningService.getInstance().getLearningStats();
      EventBroadcaster.emit('ai:trainingProgress', { stats });
      return { success: true, stats };
    } catch (e: any) {
      return { success: false, error: e?.message || String(e) };
    }
  });

  ipcMain.handle('ai:usage:dashboard', async (_e, opts?: { days?: number; channel?: string }) => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:usage:dashboard', opts || {});
      return { success: true, ...AIAssistantService.getInstance().getUsageDashboard(opts) };
    } catch (e: any) {
      return { success: false, error: e?.message || String(e) };
    }
  });

  ipcMain.handle('ai:usage:getQuota', async () => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:usage:getQuota', {});
      return { success: true, quota: AIAssistantService.getInstance().getUsageQuotaConfig() };
    } catch (e: any) {
      return { success: false, error: e?.message || String(e) };
    }
  });

  ipcMain.handle('ai:usage:saveQuota', async (_e, cfg: any) => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:usage:saveQuota', cfg || {});
      const quota = AIAssistantService.getInstance().saveUsageQuotaConfig(cfg || {});
      return { success: true, quota };
    } catch (e: any) {
      return { success: false, error: e?.message || String(e) };
    }
  });

  ipcMain.handle('ai:usage:clearCooldown', async (_e, params?: { assistantId?: string }) => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:usage:clearCooldown', params || {});
      AIAssistantService.getInstance().clearAssistantCooldowns(params?.assistantId);
      return { success: true };
    } catch (e: any) {
      return { success: false, error: e?.message || String(e) };
    }
  });

  ipcMain.handle('ai:system:autoSetup', async () => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:system:autoSetup', {});
      return AIAssistantService.getInstance().autoConfigureSystemAI();
    } catch (e: any) {
      return { success: false, backupCount: 0, linkedFallback: false, message: e?.message || String(e) };
    }
  });

  ipcMain.handle('ai:learning:distillConversation', async (_e, params: { zaloId: string; threadId: string; assistantId?: string }) => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:learning:distillConversation', params, { timeoutMs: 45_000 });
      return await AILearningService.getInstance().distillConversation(params);
    } catch (e: any) {
      return { success: false, error: e.message, learnedCount: 0, items: [], usedAi: false };
    }
  });

  ipcMain.handle('ai:learning:recordFeedback', async (_e, params: any) => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:learning:recordFeedback', params);
      return AILearningService.getInstance().recordCopilotFeedback(params);
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('ai:learning:promoteToKb', async (_e, { id }: { id: number }) => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:learning:promoteToKb', { id });
      return AILearningService.getInstance().promoteMemoryToKnowledgeDoc(Number(id));
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('ai:learning:proposeActions', async (_e, params?: { zaloId?: string; channel?: string }) => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:learning:proposeActions', params || {}, { timeoutMs: 45_000 });
      return await AILearningService.getInstance().generateOperationalProposals(params?.zaloId, params?.channel);
    } catch (e: any) {
      return { success: false, usedAi: false, proposals: [], error: e.message };
    }
  });

  ipcMain.handle('ai:learning:applyProposal', async (_e, params: { kind: any; payload: any; zaloId?: string }) => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:learning:applyProposal', params);
      return AILearningService.getInstance().applyOperationalProposal(params);
    } catch (e: any) {
      return { success: false, message: e.message };
    }
  });

  ipcMain.handle('ai:learning:staffCoaching', async (_e, params?: { zaloId?: string }) => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:learning:staffCoaching', params || {}, { timeoutMs: 60_000 });
      return await AILearningService.getInstance().generateStaffOperationalCoaching(params?.zaloId);
    } catch (e: any) {
      return { success: false, usedAi: false, error: e?.message || String(e) };
    }
  });

  // ─── System-wide AI Assistant (used across Dashboard, CRM Campaigns, Analytics, Chat, ERP) ─
  ipcMain.handle('ai:system:ask', async (_e, params: {
    prompt: string;
    assistantId?: string;
    context?: string;
    channel?: string;
    useRag?: boolean;
    history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  }) => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:system:ask', params, { timeoutMs: 60_000 });
      const aiSvc = AIAssistantService.getInstance();
      const assistant =
        (params.assistantId && aiSvc.getAssistant(params.assistantId)) ||
        aiSvc.getDefaultAssistant() ||
        aiSvc.listAssistants().find((a: any) => a.enabled);
      if (!assistant || !assistant.enabled) {
        return {
          success: false,
          error: tr('Chưa có Trợ lý AI nào đang bật. Hãy đăng nhập Claude / Gemini / Codex hoặc thêm API Model trong tab "Tài khoản AI".'),
        };
      }

      const ragSnippets = params.useRag !== false
        ? KnowledgeRagService.getInstance().retrieveForQuery(params.prompt || '', {
            topK: 3,
            maxChars: 2400,
            assistantId: assistant.id,
            channel: params.channel,
          })
        : [];
      const ragBlock = ragSnippets.length > 0
        ? '\n\nKHO TRI THỨC & TRÍ NHỚ AI ĐÃ HỌC:\n' + ragSnippets.map((s, i) => `[${i + 1}] ${s.title}: ${s.excerpt}`).join('\n')
        : '';

      const chNote = params.channel && params.channel !== 'all'
        ? `\nPhạm vi nền tảng đang hỏi: ${params.channel.toUpperCase()} (chỉ dùng tri thức của nền tảng này + tài liệu chung).`
        : '';

      const systemPrompt =
        `Bạn là Trợ lý AI vận hành toàn hệ thống Zago Care (Zalo / Facebook / Telegram CRM, chiến dịch, CSKH, phân tích số liệu).\n` +
        `Trả lời ngắn gọn, thực chiến, bằng tiếng Việt.` +
        chNote +
        (params.context ? `\nBối cảnh trang hiện tại: ${params.context}` : '') +
        ragBlock;

      const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
        { role: 'system', content: systemPrompt },
        ...((params.history || []).slice(-10).map((m) => ({ role: m.role, content: String(m.content || '').slice(0, 2000) }))),
        { role: 'user', content: String(params.prompt || '').trim() },
      ];

      const resp = await aiSvc.chatRaw(
        assistant.id,
        messages,
        { maxTokens: 1400, temperature: 0.5 },
        { feature: 'chat', channel: params.channel && params.channel !== 'all' ? params.channel : 'system' },
      );
      return {
        success: true,
        result: resp.result,
        assistantName: resp.usedAssistantName || assistant.name,
        platform: assistant.platform,
        model: resp.usedModel || assistant.model,
        failoverFrom: resp.failoverFrom,
        sources: ragSnippets,
      };
    } catch (e: any) {
      return { success: false, error: e?.message || String(e) };
    }
  });

  ipcMain.handle('ai:system:generateCampaignVariants', async (_e, params: {
    goal: string;
    currentText?: string;
    count?: number;
    assistantId?: string;
  }) => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:system:generateCampaignVariants', params, { timeoutMs: 60_000 });
      const aiSvc = AIAssistantService.getInstance();
      const assistant =
        (params.assistantId && aiSvc.getAssistant(params.assistantId)) ||
        aiSvc.getDefaultAssistant() ||
        aiSvc.listAssistants().find((a: any) => a.enabled);
      if (!assistant || !assistant.enabled) {
        return {
          success: false,
          variants: [],
          followup: '',
          error: tr('Chưa có Trợ lý AI nào đang bật. Hãy mở mục Zago AI Hub để đăng nhập Claude / Gemini / Codex hoặc nhập API key.'),
        };
      }

      const count = Math.max(1, Math.min(5, Number(params.count) || 3));
      const ragSnippets = KnowledgeRagService.getInstance().retrieveForQuery(
        `${params.goal || ''} ${params.currentText || ''}`,
        { topK: 3, maxChars: 2000, assistantId: assistant.id },
      );
      const kbText = ragSnippets.length > 0
        ? `\nThông tin nội bộ liên quan:\n${ragSnippets.map((s) => `- ${s.title}: ${s.excerpt}`).join('\n')}`
        : '';

      const prompt =
        `Viết ${count} biến thể tin nhắn Zalo CSKH/bán hàng tự nhiên, thân thiện, tránh từ ngữ bị đánh spam, có chèn biến {name} để cá nhân hóa, cộng thêm 1 tin nhắn Follow-up nhắc lại sau 24 giờ.\n` +
        `Mục tiêu chiến dịch: ${params.goal || 'Giới thiệu dịch vụ / chăm sóc khách hàng'}\n` +
        (params.currentText?.trim() ? `Nội dung gốc cần viết lại đa dạng:\n${params.currentText.trim()}\n` : '') +
        kbText +
        `\n\nCHỈ trả về JSON hợp lệ theo cấu trúc: {"variants":["biến thể 1","biến thể 2",...],"followup":"tin nhắn follow-up sau 24h"}`;

      const resp = await aiSvc.chatRaw(
        assistant.id,
        [
          { role: 'system', content: 'Bạn là chuyên gia copywriting Zalo CRM chống spam. Chỉ trả về JSON hợp lệ.' },
          { role: 'user', content: prompt },
        ],
        { maxTokens: 1400, temperature: 0.7 },
      );
      const raw = String(resp.result || '').trim();
      const s = raw.indexOf('{');
      const e = raw.lastIndexOf('}');
      if (s !== -1 && e > s) {
        try {
          const parsed = JSON.parse(raw.slice(s, e + 1));
          const variants = Array.isArray(parsed.variants) ? parsed.variants.map((v: any) => String(v || '').trim()).filter(Boolean) : [];
          const followup = String(parsed.followup || '').trim();
          if (variants.length > 0) {
            return { success: true, variants, followup, assistantName: assistant.name };
          }
        } catch {}
      }
      return { success: true, variants: [raw], followup: '', assistantName: assistant.name };
    } catch (e: any) {
      return { success: false, variants: [], followup: '', error: e?.message || String(e) };
    }
  });

  // ─── AI Contextual Follow-up Sequences (1 / 3 / 7 / 30 days customer care) ──
  ipcMain.handle('ai:followup:enroll', async (_e, params: {
    ownerZaloId: string;
    contactId: string;
    displayName?: string;
    channel?: string;
    campaignId?: number;
    days?: number[];
    careGoal?: FollowupCareGoal;
    useAiContext?: boolean;
    stopOnReply?: boolean;
    customTemplates?: Record<number, string>;
  }) => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:followup:enroll', params, { timeoutMs: 20_000 });
      return AIFollowupService.getInstance().enrollSequence(params);
    } catch (e: any) {
      return { success: false, sequenceKey: '', scheduledCount: 0, steps: [], error: e?.message || String(e) };
    }
  });

  ipcMain.handle('ai:followup:preview', async (_e, params: {
    ownerZaloId: string;
    contactId: string;
    displayName?: string;
    stepDay: number;
    careGoal?: FollowupCareGoal;
    templateMessage?: string;
    useAiContext?: boolean;
  }) => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:followup:preview', params, { timeoutMs: 45_000 });
      const res = await AIFollowupService.getInstance().draftContextualMessage({
        ...params,
        allowWebAi: true,
      });
      return { success: true, ...res };
    } catch (e: any) {
      return { success: false, message: '', contextSnapshot: '', usedAi: false, error: e?.message || String(e) };
    }
  });

  ipcMain.handle('ai:followup:list', async (_e, opts?: { ownerZaloId?: string; contactId?: string; status?: string; limit?: number }) => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:followup:list', opts || {});
      const items = DatabaseService.getInstance().listAIFollowupSteps(opts || {});
      return { success: true, items, careGoals: CARE_GOAL_META, defaultDays: [...DEFAULT_FOLLOWUP_DAYS] };
    } catch (e: any) {
      return { success: false, items: [], error: e?.message || String(e) };
    }
  });

  ipcMain.handle('ai:followup:cancelStep', async (_e, params: { id: number }) => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:followup:cancelStep', params);
      const db = DatabaseService.getInstance();
      db.updateAIFollowupStepStatus(Number(params.id), 'cancelled');
      db.save();
      return { success: true };
    } catch (e: any) {
      return { success: false, error: e?.message || String(e) };
    }
  });

  ipcMain.handle('ai:followup:cancelSequence', async (_e, params: { ownerZaloId: string; contactId: string; sequenceKey: string }) => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:followup:cancelSequence', params);
      const db = DatabaseService.getInstance();
      const count = db.cancelRemainingSequenceSteps(params.ownerZaloId, params.contactId, params.sequenceKey, 'cancelled');
      db.save();
      return { success: true, cancelled: count };
    } catch (e: any) {
      return { success: false, cancelled: 0, error: e?.message || String(e) };
    }
  });

  ipcMain.handle('ai:followup:sendNow', async (_e, params: { id: number }) => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:followup:sendNow', params, { timeoutMs: 45_000 });
      return await AIFollowupService.getInstance().sendStepNow(Number(params.id));
    } catch (e: any) {
      return { success: false, error: e?.message || String(e) };
    }
  });

  ipcMain.handle('ai:followup:scanEnroll', async (_e, params?: {
    ownerZaloId?: string; daysInactiveMinHours?: number; maxDaysOld?: number; limit?: number;
    careGoal?: 'customer_care' | 'post_purchase' | 'lead_nurture' | 'reactivation';
  }) => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:followup:scanEnroll', params || {}, { timeoutMs: 45_000 });
      return await AIFollowupService.getInstance().scanAndEnrollRecentThreads(params || {});
    } catch (e: any) {
      return { success: false, enrolled: 0, scanned: 0, items: [], error: e?.message || String(e) };
    }
  });

  ipcMain.handle('ai:followup:dncList', async (_e, params?: { ownerZaloId?: string }) => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:followup:dncList', params || {});
      return { success: true, items: DatabaseService.getInstance().listFollowupDnc(params?.ownerZaloId) };
    } catch (e: any) {
      return { success: false, items: [], error: e?.message || String(e) };
    }
  });

  ipcMain.handle('ai:followup:dncRemove', async (_e, params: { ownerZaloId: string; contactId: string }) => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:followup:dncRemove', params);
      const db = DatabaseService.getInstance();
      db.removeFollowupDnc(params.ownerZaloId, params.contactId);
      db.save();
      return { success: true };
    } catch (e: any) {
      return { success: false, error: e?.message || String(e) };
    }
  });

  // ─── ZAGO15 #13: AI Speech-to-Text (Voice Transcription) ───────────────
  ipcMain.handle('ai:voice:transcribe', async (_e, params: { ownerZaloId: string; msgId: string; threadId?: string; audioPath: string; language?: string; force?: boolean }) => {
    try {
      const AITranscriptionService = require('../../../src/services/ai/AITranscriptionService').default;
      return await AITranscriptionService.getInstance().transcribeAudio(params);
    } catch (e: any) {
      return { success: false, error: e?.message || String(e) };
    }
  });

  ipcMain.handle('ai:voice:getTranscript', async (_e, params: { ownerZaloId: string; msgId: string }) => {
    try {
      const AITranscriptionService = require('../../../src/services/ai/AITranscriptionService').default;
      return { success: true, record: AITranscriptionService.getInstance().getTranscript(params.ownerZaloId, params.msgId) };
    } catch (e: any) {
      return { success: false, record: null, error: e?.message || String(e) };
    }
  });

  // ─── ZAGO15 #14: AI Vision / OCR (Orders, Invoices, Products) ──────────
  ipcMain.handle('ai:vision:analyzeImage', async (_e, params: { ownerZaloId: string; msgId: string; imagePath: string; imageKey?: string; mode?: any; force?: boolean }) => {
    try {
      const AIVisionService = require('../../../src/services/ai/AIVisionService').default;
      return await AIVisionService.getInstance().analyzeImage(params);
    } catch (e: any) {
      return { success: false, error: e?.message || String(e) };
    }
  });

  ipcMain.handle('ai:vision:getResult', async (_e, params: { ownerZaloId: string; msgId: string; imageKey?: string; mode?: any }) => {
    try {
      const AIVisionService = require('../../../src/services/ai/AIVisionService').default;
      return { success: true, result: AIVisionService.getInstance().getResult(params.ownerZaloId, params.msgId, params.imageKey, params.mode) };
    } catch (e: any) {
      return { success: false, result: null, error: e?.message || String(e) };
    }
  });

  ipcMain.handle('ai:vision:createOrderFromResult', async (_e, params: { ownerZaloId: string; contactId: string; data: any; channel?: string }) => {
    try {
      const AIVisionService = require('../../../src/services/ai/AIVisionService').default;
      return { success: true, ...AIVisionService.getInstance().createOrderFromVisionResult(params) };
    } catch (e: any) {
      return { success: false, error: e?.message || String(e) };
    }
  });

  // ─── Local Official AI CLI (Codex CLI / Claude Code / Gemini CLI — Device Code, zero Cloudflare) ──
  ipcMain.handle('ai:cli:listStatuses', async () => {
    try {
      return { success: true, statuses: AICliService.getInstance().listCliStatuses() };
    } catch (e: any) {
      Logger.error(`[aiAssistantIpc] ai:cli:listStatuses error: ${e?.message || e}`);
      return { success: false, statuses: [], error: e?.message || String(e) };
    }
  });

  ipcMain.handle('ai:cli:startDeviceAuth', async (_e, params: { provider: 'codex' | 'claude' | 'gemini' }) => {
    try {
      return await AICliService.getInstance().startDeviceAuth(params.provider);
    } catch (e: any) {
      return { success: false, provider: params.provider, error: e?.message || String(e) };
    }
  });

  ipcMain.handle('ai:cli:startBrowserLogin', async (_e, params: { provider: 'codex' | 'claude' | 'gemini' }) => {
    try {
      return await AICliService.getInstance().installAndBrowserLogin(params.provider);
    } catch (e: any) {
      return { success: false, provider: params.provider, error: e?.message || String(e) };
    }
  });

  ipcMain.handle('ai:cli:logout', async (_e, params: { provider: 'codex' | 'claude' | 'gemini' }) => {
    try {
      return AICliService.getInstance().logout(params.provider);
    } catch (e: any) {
      return { success: false, message: e?.message || String(e) };
    }
  });

  ipcMain.handle('ai:cli:syncAssistant', async (_e, params: { provider: 'codex' | 'claude' | 'gemini'; modelId?: string; setAsDefault?: boolean }) => {
    try {
      const statuses = AICliService.getInstance().listCliStatuses();
      const st = statuses.find((s: any) => s.provider === params.provider);
      if (!st || !st.installed) {
        return { success: false, error: `${st?.label || params.provider} chưa được cài đặt trên máy.` };
      }
      if (!st.loggedIn) {
        return { success: false, error: `${st.label} chưa đăng nhập. Hãy bấm "Lấy mã đăng nhập" trước.` };
      }
      const aiSvc = AIAssistantService.getInstance();
      const existing = aiSvc.listAssistants().find((a) => a.platform === st.platformId);
      const model = params.modelId || st.defaultModel || 'auto';
      const saved = aiSvc.saveAssistant({
        ...(existing || {}),
        id: existing?.id,
        name: `${st.label}`,
        platform: st.platformId as any,
        model,
        apiKey: 'cli-local',
        enabled: true,
        isDefault: params.setAsDefault ?? true,
        maxTokens: existing?.maxTokens || 2048,
        temperature: existing?.temperature ?? 0.7,
      });
      aiSvc.autoConfigureSystemAI();
      AIActivityService.getInstance().record({
        kind: 'system',
        status: 'success',
        title: `Đã kích hoạt ${st.label} (${model}) làm Trợ lý AI mặc định`,
        platform: st.platformId,
        model,
        channel: 'system',
      });
      return { success: true, assistantId: saved };
    } catch (e: any) {
      return { success: false, error: e?.message || String(e) };
    }
  });

  ipcMain.handle('ai:cli:test', async (_e, params: { provider: 'codex' | 'claude' | 'gemini'; modelId?: string }) => {
    const start = Date.now();
    try {
      const res = await AICliService.getInstance().completeViaCli(
        params.provider,
        params.modelId || 'auto',
        [{ role: 'user', content: 'Trả lời ngắn gọn 1 câu tiếng Việt: Kết nối CLI thành công!' }],
      );
      const latencyMs = Date.now() - start;
      AIActivityService.getInstance().record({
        kind: 'health',
        status: 'success',
        title: `Kiểm tra ${params.provider.toUpperCase()} CLI thành công`,
        detail: res.result.slice(0, 140),
        platform: `cli_${params.provider}`,
        model: res.model,
        latencyMs,
        tokens: res.totalTokens,
        channel: 'system',
      });
      return {
        success: true,
        latencyMs,
        model: res.model,
        sample: res.result.slice(0, 200),
        totalTokens: res.totalTokens,
      };
    } catch (e: any) {
      const latencyMs = Date.now() - start;
      AIActivityService.getInstance().record({
        kind: 'health',
        status: 'error',
        title: `Kiểm tra ${params.provider.toUpperCase()} CLI thất bại`,
        detail: e?.message || String(e),
        platform: `cli_${params.provider}`,
        latencyMs,
        channel: 'system',
      });
      return { success: false, latencyMs, error: e?.message || String(e) };
    }
  });

  // ─── Live AI Activity Monitor & All-Model Connection Health Check ───────────
  ipcMain.handle('ai:activity:list', async (_e, opts?: { limit?: number }) => {
    try {
      const learningStats = AILearningService.getInstance().getLearningStats();
      const failover = AIAssistantService.getInstance().getFailoverStatus();
      const followupsPending = DatabaseService.getInstance().listAIFollowupSteps({ status: 'pending', limit: 200 }).length;
      const progList = Array.isArray(learningStats.progress) ? learningStats.progress : [];
      const scannedThreads = progList.reduce((acc, p) => acc + (Number(p?.scannedThreads) || 0), 0);
      const totalThreads = progList.reduce((acc, p) => acc + (Number(p?.totalThreads) || 0), 0);
      const percent = totalThreads > 0 ? Math.min(100, Math.round((scannedThreads / totalThreads) * 100)) : 0;
      return {
        success: true,
        entries: AIActivityService.getInstance().list(opts?.limit || 80),
        runtime: {
          autoLearnEnabled: learningStats.autoLearnEnabled,
          trainingRunning: learningStats.silentTraining?.lastSummary || '',
          totalMemories: learningStats.totalMemories,
          scannedThreads,
          totalThreads,
          percent,
          followupsPending,
          assistantsCount: failover.assistants.length,
          readyModelsCount: failover.assistants.filter((a) => !a.inCooldown).length,
        },
      };
    } catch (e: any) {
      return { success: false, entries: [], error: e?.message || String(e) };
    }
  });

  ipcMain.handle('ai:activity:clear', async () => {
    AIActivityService.getInstance().clear();
    return { success: true };
  });

  ipcMain.handle('ai:healthCheckAll', async (_e, opts?: { livePing?: boolean }) => {
    try {
      return await AIAssistantService.getInstance().healthCheckAll(Boolean(opts?.livePing));
    } catch (e: any) {
      return { success: false, items: [], cliStatuses: [], webSessions: [], error: e?.message || String(e) };
    }
  });

  // ─── 1-Click OAuth PKCE & Smart Key Connect (Easy AI Login) ──────────────
  ipcMain.handle('ai:oauth:start', async () => {
    try {
      if (isEmployeeMode()) return { success: false, error: tr('Đăng nhập tài khoản AI chỉ thực hiện trên máy chủ') };
      return await AIOAuthService.getInstance().startOpenRouterOAuth();
    } catch (e: any) {
      return { success: false, error: e?.message || String(e) };
    }
  });

  ipcMain.handle('ai:oauth:cancel', async () => {
    try {
      AIOAuthService.getInstance().cancelPending();
      return { success: true };
    } catch (e: any) {
      return { success: false, error: e?.message || String(e) };
    }
  });

  ipcMain.handle('ai:oauth:status', async () => {
    try {
      return { success: true, ...AIOAuthService.getInstance().getStatus() };
    } catch (e: any) {
      return { success: false, status: 'idle', error: e?.message || String(e) };
    }
  });

  ipcMain.handle('ai:smartConnect', async (_e, params: { apiKey?: string; fromClipboard?: boolean; platform?: string; model?: string; baseUrl?: string }) => {
    try {
      if (isEmployeeMode()) return await proxyToBossWithResult('ai:smartConnect', params || {}, { timeoutMs: 35_000 });
      return await AIOAuthService.getInstance().smartConnectKey(params || {});
    } catch (e: any) {
      return { success: false, error: e?.message || String(e) };
    }
  });
}

