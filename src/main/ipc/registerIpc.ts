import crypto from 'node:crypto';
import fs from 'node:fs';
import { app, dialog, ipcMain } from 'electron';
import { IPC } from '../../shared/ipc';
import {
  apiKeyInputSchema,
  appSettingsSchema,
  automationActionInputSchema,
  browserBoundsSchema,
  createChatInputSchema,
  launchMaterialSchema,
  navigateUrlSchema,
  navSectionSchema,
  renameChatInputSchema,
  sendMessageInputSchema,
} from '../../shared/schemas';
import { redactSecrets } from '../../shared/redact';
import type { ApiKeyStatus, AppSettings, NavSection } from '../../shared/types';
import type { LocalDatabase } from '../persistence/database';
import type { SecretsService } from '../secrets/secretsService';
import type { PlusVibeClient } from '../ai/plusVibeClient';
import type { BrowserManager } from '../browser/browserManager';
import type { AgentOrchestrator } from '../ai/agentOrchestrator';
import type { SchedulerService } from '../automations/schedulerService';
import type { NotificationService } from '../notifications/notificationService';
import type { WindowManager } from '../windows/windowManager';
import { applyWindowsAutostart } from '../tray/trayManager';

export interface IpcDependencies {
  db: LocalDatabase;
  secrets: SecretsService;
  client: PlusVibeClient;
  browser: BrowserManager;
  orchestrator: AgentOrchestrator;
  scheduler: SchedulerService;
  notifications: NotificationService;
  windows: WindowManager;
  onQuitRequested: () => void;
}

export function registerIpcHandlers(deps: IpcDependencies): void {
  const { db, secrets, client, browser, orchestrator, scheduler, notifications, windows } = deps;

  let cachedApiStatus: ApiKeyStatus = {
    hasKey: secrets.hasApiKey(),
    maskedHint: secrets.getMaskedHint(),
    connected: false,
    balanceRub: null,
    lastCheckedAt: null,
    lastError: null,
  };

  async function verifyKeyNow(): Promise<ApiKeyStatus> {
    const key = secrets.getApiKey();
    if (!key) {
      cachedApiStatus = {
        hasKey: false,
        maskedHint: null,
        connected: false,
        balanceRub: null,
        lastCheckedAt: new Date().toISOString(),
        lastError: null,
      };
      return cachedApiStatus;
    }

    const settings = db.getSettings();
    try {
      await client.listModels(settings.api.baseUrl, key);
      const balanceRub = await client.getBalance(settings.api.baseUrl, key);
      cachedApiStatus = {
        hasKey: true,
        maskedHint: secrets.getMaskedHint(),
        connected: true,
        balanceRub,
        lastCheckedAt: new Date().toISOString(),
        lastError: null,
      };
    } catch (err) {
      cachedApiStatus = {
        hasKey: true,
        maskedHint: secrets.getMaskedHint(),
        connected: false,
        balanceRub: null,
        lastCheckedAt: new Date().toISOString(),
        lastError: redactSecrets(err instanceof Error ? err.message : String(err)),
      };
    }
    return cachedApiStatus;
  }

  // --- App & Settings ---
  ipcMain.handle(IPC.SETTINGS_GET, () => db.getSettings());

  ipcMain.handle(IPC.SETTINGS_UPDATE, (_e, rawSettings: unknown) => {
    const parsed = appSettingsSchema.parse(rawSettings) as AppSettings;
    const saved = db.saveSettings(parsed);
    applyWindowsAutostart(saved.system.launchOnLogin);
    windows.broadcast(IPC.EVENT_SETTINGS_UPDATED, saved);
    return saved;
  });

  ipcMain.handle(IPC.API_KEY_STATUS, () => ({
    ...cachedApiStatus,
    hasKey: secrets.hasApiKey(),
    maskedHint: secrets.getMaskedHint(),
  }));

  ipcMain.handle(IPC.API_KEY_SAVE, async (_e, raw: unknown) => {
    const { apiKey } = apiKeyInputSchema.parse(raw);
    secrets.setApiKey(apiKey);
    return await verifyKeyNow();
  });

  ipcMain.handle(IPC.API_KEY_DELETE, () => {
    secrets.deleteApiKey();
    cachedApiStatus = {
      hasKey: false,
      maskedHint: null,
      connected: false,
      balanceRub: null,
      lastCheckedAt: new Date().toISOString(),
      lastError: null,
    };
    return cachedApiStatus;
  });

  ipcMain.handle(IPC.API_KEY_TEST, async () => await verifyKeyNow());

  ipcMain.handle(IPC.API_MODELS_LIST, async () => {
    const key = secrets.getApiKey();
    if (!key) return [];
    const settings = db.getSettings();
    try {
      return await client.listModels(settings.api.baseUrl, key);
    } catch {
      return [];
    }
  });

  ipcMain.handle(IPC.APP_PICK_AUDIO_FILE, async () => {
    const win = windows.getMainWindow();
    const opts = {
      title: 'Выберите звуковой файл (.wav или .mp3)',
      properties: ['openFile'] as Array<'openFile'>,
      filters: [{ name: 'Аудиофайлы', extensions: ['wav', 'mp3'] }],
    };
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    if (res.canceled || res.filePaths.length === 0) {
      return { path: null };
    }
    return { path: res.filePaths[0] };
  });

  ipcMain.handle(IPC.APP_TEST_SOUND, (_e, kind: 'normal' | 'urgent') => {
    notifications.testSound(kind === 'urgent' ? 'urgent' : 'normal');
  });

  ipcMain.handle(IPC.APP_STOP_URGENT_SOUND, () => {
    windows.broadcast(IPC.EVENT_SOUND_ALERT, {
      kind: 'normal',
      title: '',
      body: '',
      repeat: false,
      customPath: null,
      volume: 0,
    });
  });

  ipcMain.handle(IPC.APP_FOCUS_MAIN, (_e, section?: unknown) => {
    const parsedSection = section ? navSectionSchema.safeParse(section) : null;
    windows.focusMainWindow(parsedSection?.success ? (parsedSection.data as NavSection) : undefined);
  });

  ipcMain.handle(IPC.APP_QUIT, () => {
    deps.onQuitRequested();
  });

  ipcMain.handle(IPC.APP_VERSION, () => app.getVersion());

  ipcMain.handle(IPC.APP_EXPORT_DIAGNOSTICS, async () => {
    const win = windows.getMainWindow();
    const opts = {
      title: 'Сохранить диагностический отчёт (без секретов)',
      defaultPath: `mesh-ai-diagnostics-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }],
    };
    const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
    if (res.canceled || !res.filePath) {
      return { savedPath: null };
    }
    const settings = db.getSettings();
    const report = {
      exportedAt: new Date().toISOString(),
      appVersion: app.getVersion(),
      platform: process.platform,
      mode: settings.mode,
      apiBaseUrl: settings.api.baseUrl,
      apiModel: settings.api.model,
      hasApiKey: secrets.hasApiKey(),
      automationsCount: db.listAutomations().length,
      chatsCount: db.listChats().length,
      recentEvents: db.listRecentAgentEvents(80).map((evt) => ({
        ...evt,
        summary: redactSecrets(evt.summary),
      })),
    };
    fs.writeFileSync(res.filePath, JSON.stringify(report, null, 2), 'utf8');
    return { savedPath: res.filePath };
  });

  ipcMain.handle(IPC.APP_WIPE_ALL_DATA, async () => {
    orchestrator.emergencyStop();
    scheduler.setGlobalPaused(true);
    secrets.deleteApiKey();
    db.wipeAll();
    await browser.clearSessionData();
    applyWindowsAutostart(false);
    cachedApiStatus = {
      hasKey: false,
      maskedHint: null,
      connected: false,
      balanceRub: null,
      lastCheckedAt: null,
      lastError: null,
    };
    const defaultSettings = db.getSettings();
    windows.broadcast(IPC.EVENT_SETTINGS_UPDATED, defaultSettings);
    windows.broadcast(IPC.EVENT_AUTOMATIONS_UPDATED, []);
    windows.broadcast(IPC.EVENT_MESH_UPDATED, db.getMeshSnapshot());
    scheduler.setGlobalPaused(false);
    return { ok: true };
  });

  // --- Chats & Agent ---
  ipcMain.handle(IPC.CHATS_LIST, () => {
    const list = db.listChats();
    if (list.length === 0) {
      const first = db.createChat(`chat_${crypto.randomUUID().slice(0, 8)}`, 'Новый диалог');
      return [first];
    }
    return list;
  });

  ipcMain.handle(IPC.CHATS_CREATE, (_e, raw?: unknown) => {
    const parsed = createChatInputSchema.safeParse(raw ?? {});
    const title = parsed.success && parsed.data.title ? parsed.data.title : 'Новый диалог';
    return db.createChat(`chat_${crypto.randomUUID().slice(0, 8)}`, title);
  });

  ipcMain.handle(IPC.CHATS_RENAME, (_e, raw: unknown) => {
    const { chatId, title } = renameChatInputSchema.parse(raw);
    const updated = db.renameChat(chatId, title);
    if (!updated) throw new Error('Диалог не найден');
    return updated;
  });

  ipcMain.handle(IPC.CHATS_TOGGLE_PIN, (_e, chatId: unknown) => {
    if (typeof chatId !== 'string' || !chatId) throw new Error('Неверный chatId');
    const updated = db.togglePinChat(chatId);
    if (!updated) throw new Error('Диалог не найден');
    return updated;
  });

  ipcMain.handle(IPC.CHATS_DELETE, (_e, chatId: unknown) => {
    if (typeof chatId !== 'string' || !chatId) throw new Error('Неверный chatId');
    db.deleteChat(chatId);
    return { ok: true };
  });

  ipcMain.handle(IPC.MESSAGES_LIST, (_e, chatId: unknown) => {
    if (typeof chatId !== 'string' || !chatId) return [];
    return db.listMessages(chatId);
  });

  ipcMain.handle(IPC.AGENT_SEND_COMMAND, async (_e, raw: unknown) => {
    const { chatId, text } = sendMessageInputSchema.parse(raw);
    return await orchestrator.handleUserCommand(chatId, text);
  });

  ipcMain.handle(IPC.AGENT_GET_STATE, () => orchestrator.getState());
  ipcMain.handle(IPC.AGENT_PAUSE, () => orchestrator.pause());
  ipcMain.handle(IPC.AGENT_RESUME, () => orchestrator.resume());
  ipcMain.handle(IPC.AGENT_EMERGENCY_STOP, () => orchestrator.emergencyStop());
  ipcMain.handle(IPC.AGENT_HISTORY, (_e, limit?: unknown) => {
    const n = typeof limit === 'number' && limit > 0 && limit <= 500 ? limit : 100;
    return db.listRecentAgentEvents(n);
  });

  // --- Browser ---
  ipcMain.handle(IPC.BROWSER_SET_VISIBLE, (_e, visible: unknown) => {
    browser.setVisible(Boolean(visible));
  });

  ipcMain.handle(IPC.BROWSER_SET_BOUNDS, (_e, raw: unknown) => {
    const bounds = browserBoundsSchema.parse(raw);
    browser.setBounds(bounds);
  });

  ipcMain.handle(IPC.BROWSER_GET_TABS, () => browser.getTabs());

  ipcMain.handle(IPC.BROWSER_NAVIGATE, async (_e, raw: unknown) => {
    const { url, tabId } = navigateUrlSchema.parse(raw);
    return await browser.navigate(url, tabId);
  });

  ipcMain.handle(IPC.BROWSER_NEW_TAB, (_e, url?: unknown) => {
    return browser.createTab(typeof url === 'string' && url.trim() ? url : undefined, true);
  });

  ipcMain.handle(IPC.BROWSER_CLOSE_TAB, (_e, tabId: unknown) => {
    if (typeof tabId === 'string') browser.closeTab(tabId);
  });

  ipcMain.handle(IPC.BROWSER_SWITCH_TAB, (_e, tabId: unknown) => {
    if (typeof tabId === 'string') browser.switchTab(tabId);
  });

  ipcMain.handle(IPC.BROWSER_BACK, async () => await browser.goBack());
  ipcMain.handle(IPC.BROWSER_FORWARD, async () => await browser.goForward());
  ipcMain.handle(IPC.BROWSER_RELOAD, async () => await browser.reload());
  ipcMain.handle(IPC.BROWSER_SET_ZOOM, async (_e, factor: unknown) => {
    const num = typeof factor === 'number' && Number.isFinite(factor) ? factor : 1;
    return await browser.setZoom(num);
  });
  ipcMain.handle(IPC.BROWSER_FIND_IN_PAGE, (_e, raw: unknown) => {
    const obj = raw && typeof raw === 'object' ? (raw as { text?: unknown; forward?: unknown }) : {};
    browser.findInPage(typeof obj.text === 'string' ? obj.text : '', obj.forward !== false);
  });
  ipcMain.handle(IPC.BROWSER_STOP_FIND, () => browser.stopFindInPage());
  ipcMain.handle(IPC.BROWSER_OPEN_EXTERNAL, async (_e, url?: unknown) => {
    return await browser.openExternal(typeof url === 'string' ? url : undefined);
  });
  ipcMain.handle(IPC.BROWSER_OPEN_MESH_LOGIN, async () => await browser.openMeshLogin());

  ipcMain.handle(IPC.BROWSER_CLEAR_SESSION, async () => {
    await browser.clearSessionData();
    const prev = db.getMeshSnapshot();
    const cleared = db.saveMeshSnapshot({
      ...prev,
      connected: false,
      accountName: null,
      studentId: null,
      profileId: null,
      profileRole: null,
      className: null,
      schoolName: null,
      schedule: [],
      grades: [],
      tasks: [],
      syncError: 'Сессия МЭШ удалена. Войдите снова во встроенном браузере.',
    });
    windows.broadcast(IPC.EVENT_MESH_UPDATED, cleared);
    return { ok: true };
  });

  // --- MESH ---
  ipcMain.handle(IPC.MESH_GET_SNAPSHOT, () => db.getMeshSnapshot());

  ipcMain.handle(IPC.MESH_SYNC_NOW, async (_e, section?: unknown) => {
    const parsed = section ? navSectionSchema.safeParse(section) : null;
    const prev = db.getMeshSnapshot();
    const next = await browser.syncMeshSnapshot(prev, parsed?.success ? parsed.data : undefined);
    const saved = db.saveMeshSnapshot(next);
    windows.broadcast(IPC.EVENT_MESH_UPDATED, saved);
    return saved;
  });

  ipcMain.handle(IPC.MESH_LAUNCH_MATERIAL, async (_e, raw: unknown) => {
    const parsed = launchMaterialSchema.parse(raw ?? {});
    const snap = db.getMeshSnapshot();
    return await browser.launchMaterial(parsed, {
      profileId: snap.profileId,
      profileRole: snap.profileRole,
      studentId: snap.studentId,
    });
  });

  // --- Automations ---
  ipcMain.handle(IPC.AUTOMATIONS_LIST, () => db.listAutomations());

  ipcMain.handle(IPC.AUTOMATIONS_TOGGLE_PAUSE, (_e, raw: unknown) => {
    const { id } = automationActionInputSchema.parse(raw);
    return scheduler.togglePause(id);
  });

  ipcMain.handle(IPC.AUTOMATIONS_DELETE, (_e, raw: unknown) => {
    const { id } = automationActionInputSchema.parse(raw);
    db.deleteAutomation(id);
    windows.broadcast(IPC.EVENT_AUTOMATIONS_UPDATED, db.listAutomations());
    return { ok: true };
  });

  ipcMain.handle(IPC.AUTOMATIONS_RUN_NOW, async (_e, raw: unknown) => {
    const { id } = automationActionInputSchema.parse(raw);
    return await scheduler.runNow(id);
  });
}
