import { contextBridge, ipcRenderer } from 'electron';
import { IPC, type ChatStreamDelta, type ElectronBridgeApi } from '../shared/ipc';
import type {
  AgentEvent,
  AgentRunState,
  ApiKeyStatus,
  AppSettings,
  AutomationRule,
  BrowserBounds,
  BrowserTabInfo,
  ChatMessage,
  ChatThread,
  MeshSnapshot,
  ModelInfo,
  NavSection,
  SoundAlertPayload,
} from '../shared/types';

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

const api: ElectronBridgeApi = {
  // App & Settings
  getSettings: () => ipcRenderer.invoke(IPC.SETTINGS_GET) as Promise<AppSettings>,
  updateSettings: (next) => ipcRenderer.invoke(IPC.SETTINGS_UPDATE, next) as Promise<AppSettings>,
  getApiKeyStatus: () => ipcRenderer.invoke(IPC.API_KEY_STATUS) as Promise<ApiKeyStatus>,
  saveApiKey: (apiKey) => ipcRenderer.invoke(IPC.API_KEY_SAVE, { apiKey }) as Promise<ApiKeyStatus>,
  deleteApiKey: () => ipcRenderer.invoke(IPC.API_KEY_DELETE) as Promise<ApiKeyStatus>,
  testApiKey: () => ipcRenderer.invoke(IPC.API_KEY_TEST) as Promise<ApiKeyStatus>,
  listModels: () => ipcRenderer.invoke(IPC.API_MODELS_LIST) as Promise<ModelInfo[]>,
  exportDiagnostics: () =>
    ipcRenderer.invoke(IPC.APP_EXPORT_DIAGNOSTICS) as Promise<{ savedPath: string | null }>,
  wipeAllData: () => ipcRenderer.invoke(IPC.APP_WIPE_ALL_DATA) as Promise<{ ok: boolean }>,
  pickAudioFile: () => ipcRenderer.invoke(IPC.APP_PICK_AUDIO_FILE) as Promise<{ path: string | null }>,
  testSound: (kind) => ipcRenderer.invoke(IPC.APP_TEST_SOUND, kind) as Promise<void>,
  stopUrgentSound: () => ipcRenderer.invoke(IPC.APP_STOP_URGENT_SOUND) as Promise<void>,
  focusMainWindow: (section) => ipcRenderer.invoke(IPC.APP_FOCUS_MAIN, section) as Promise<void>,
  quitApp: () => ipcRenderer.invoke(IPC.APP_QUIT) as Promise<void>,
  getAppVersion: () => ipcRenderer.invoke(IPC.APP_VERSION) as Promise<string>,

  // Chats & Agent
  listChats: () => ipcRenderer.invoke(IPC.CHATS_LIST) as Promise<ChatThread[]>,
  createChat: (title) => ipcRenderer.invoke(IPC.CHATS_CREATE, { title }) as Promise<ChatThread>,
  renameChat: (chatId, title) =>
    ipcRenderer.invoke(IPC.CHATS_RENAME, { chatId, title }) as Promise<ChatThread>,
  togglePinChat: (chatId) => ipcRenderer.invoke(IPC.CHATS_TOGGLE_PIN, chatId) as Promise<ChatThread>,
  deleteChat: (chatId) => ipcRenderer.invoke(IPC.CHATS_DELETE, chatId) as Promise<{ ok: boolean }>,
  listMessages: (chatId) => ipcRenderer.invoke(IPC.MESSAGES_LIST, chatId) as Promise<ChatMessage[]>,
  sendCommand: (chatId, text) =>
    ipcRenderer.invoke(IPC.AGENT_SEND_COMMAND, { chatId, text }) as Promise<{
      ok: boolean;
      error?: string;
    }>,
  getAgentState: () => ipcRenderer.invoke(IPC.AGENT_GET_STATE) as Promise<AgentRunState>,
  pauseAgent: () => ipcRenderer.invoke(IPC.AGENT_PAUSE) as Promise<void>,
  resumeAgent: () => ipcRenderer.invoke(IPC.AGENT_RESUME) as Promise<void>,
  emergencyStopAgent: () => ipcRenderer.invoke(IPC.AGENT_EMERGENCY_STOP) as Promise<void>,
  listRecentAgentEvents: (limit) =>
    ipcRenderer.invoke(IPC.AGENT_HISTORY, limit) as Promise<AgentEvent[]>,

  // Browser
  setBrowserVisible: (visible) => ipcRenderer.invoke(IPC.BROWSER_SET_VISIBLE, visible) as Promise<void>,
  setBrowserBounds: (bounds: BrowserBounds) =>
    ipcRenderer.invoke(IPC.BROWSER_SET_BOUNDS, bounds) as Promise<void>,
  getBrowserTabs: () => ipcRenderer.invoke(IPC.BROWSER_GET_TABS) as Promise<BrowserTabInfo[]>,
  navigateBrowser: (url, tabId) =>
    ipcRenderer.invoke(IPC.BROWSER_NAVIGATE, { url, tabId }) as Promise<{
      ok: boolean;
      error?: string;
    }>,
  newBrowserTab: (url) => ipcRenderer.invoke(IPC.BROWSER_NEW_TAB, url) as Promise<BrowserTabInfo>,
  closeBrowserTab: (tabId) => ipcRenderer.invoke(IPC.BROWSER_CLOSE_TAB, tabId) as Promise<void>,
  switchBrowserTab: (tabId) => ipcRenderer.invoke(IPC.BROWSER_SWITCH_TAB, tabId) as Promise<void>,
  browserBack: () => ipcRenderer.invoke(IPC.BROWSER_BACK) as Promise<void>,
  browserForward: () => ipcRenderer.invoke(IPC.BROWSER_FORWARD) as Promise<void>,
  browserReload: () => ipcRenderer.invoke(IPC.BROWSER_RELOAD) as Promise<void>,
  setBrowserZoom: (factor) =>
    ipcRenderer.invoke(IPC.BROWSER_SET_ZOOM, factor) as Promise<{ zoomFactor: number }>,
  findInPage: (text, forward = true) =>
    ipcRenderer.invoke(IPC.BROWSER_FIND_IN_PAGE, { text, forward }) as Promise<void>,
  stopFindInPage: () => ipcRenderer.invoke(IPC.BROWSER_STOP_FIND) as Promise<void>,
  openExternalUrl: (url) =>
    ipcRenderer.invoke(IPC.BROWSER_OPEN_EXTERNAL, url) as Promise<{ ok: boolean }>,
  openMeshLogin: () => ipcRenderer.invoke(IPC.BROWSER_OPEN_MESH_LOGIN) as Promise<void>,
  clearMeshSession: () => ipcRenderer.invoke(IPC.BROWSER_CLEAR_SESSION) as Promise<{ ok: boolean }>,

  // MESH
  getMeshSnapshot: () => ipcRenderer.invoke(IPC.MESH_GET_SNAPSHOT) as Promise<MeshSnapshot>,
  syncMeshNow: (section) => ipcRenderer.invoke(IPC.MESH_SYNC_NOW, section) as Promise<MeshSnapshot>,
  launchMeshMaterial: (params) =>
    ipcRenderer.invoke(IPC.MESH_LAUNCH_MATERIAL, params) as Promise<{
      ok: boolean;
      url?: string;
      error?: string;
    }>,

  // Automations
  listAutomations: () => ipcRenderer.invoke(IPC.AUTOMATIONS_LIST) as Promise<AutomationRule[]>,
  togglePauseAutomation: (id) =>
    ipcRenderer.invoke(IPC.AUTOMATIONS_TOGGLE_PAUSE, { id }) as Promise<AutomationRule | null>,
  deleteAutomation: (id) =>
    ipcRenderer.invoke(IPC.AUTOMATIONS_DELETE, { id }) as Promise<{ ok: boolean }>,
  runAutomationNow: (id) =>
    ipcRenderer.invoke(IPC.AUTOMATIONS_RUN_NOW, { id }) as Promise<{ ok: boolean; error?: string }>,

  // Subscriptions
  onAgentState: (cb) => subscribe<AgentRunState>(IPC.EVENT_AGENT_STATE, cb),
  onChatStream: (cb) => subscribe<ChatStreamDelta>(IPC.EVENT_CHAT_STREAM, cb),
  onChatUpdated: (cb) => subscribe<string>(IPC.EVENT_CHAT_UPDATED, cb),
  onBrowserTabs: (cb) => subscribe<BrowserTabInfo[]>(IPC.EVENT_BROWSER_TABS, cb),
  onBrowserFindResult: (cb) =>
    subscribe<{ activeMatchOrdinal: number; matches: number }>(IPC.EVENT_BROWSER_FIND_RESULT, cb),
  onBrowserShortcut: (cb) =>
    subscribe<'focus-url' | 'toggle-find'>(IPC.EVENT_BROWSER_SHORTCUT, cb),
  onMeshUpdated: (cb) => subscribe<MeshSnapshot>(IPC.EVENT_MESH_UPDATED, cb),
  onAutomationsUpdated: (cb) => subscribe<AutomationRule[]>(IPC.EVENT_AUTOMATIONS_UPDATED, cb),
  onSettingsUpdated: (cb) => subscribe<AppSettings>(IPC.EVENT_SETTINGS_UPDATED, cb),
  onSoundAlert: (cb) => subscribe<SoundAlertPayload>(IPC.EVENT_SOUND_ALERT, cb),
  onNavigateSection: (cb) => subscribe<NavSection>(IPC.EVENT_NAVIGATE_SECTION, cb),
};

contextBridge.exposeInMainWorld('meshApi', api);
