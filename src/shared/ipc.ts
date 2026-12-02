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
} from './types';

export const IPC = {
  // App & Settings
  SETTINGS_GET: 'settings:get',
  SETTINGS_UPDATE: 'settings:update',
  API_KEY_STATUS: 'api-key:status',
  API_KEY_SAVE: 'api-key:save',
  API_KEY_DELETE: 'api-key:delete',
  API_KEY_TEST: 'api-key:test',
  API_MODELS_LIST: 'api:models-list',
  APP_EXPORT_DIAGNOSTICS: 'app:export-diagnostics',
  APP_WIPE_ALL_DATA: 'app:wipe-all-data',
  APP_PICK_AUDIO_FILE: 'app:pick-audio-file',
  APP_TEST_SOUND: 'app:test-sound',
  APP_STOP_URGENT_SOUND: 'app:stop-urgent-sound',
  APP_FOCUS_MAIN: 'app:focus-main',
  APP_QUIT: 'app:quit',
  APP_VERSION: 'app:version',

  // Chats & AI
  CHATS_LIST: 'chats:list',
  CHATS_CREATE: 'chats:create',
  CHATS_RENAME: 'chats:rename',
  CHATS_TOGGLE_PIN: 'chats:toggle-pin',
  CHATS_DELETE: 'chats:delete',
  MESSAGES_LIST: 'messages:list',
  AGENT_SEND_COMMAND: 'agent:send-command',
  AGENT_GET_STATE: 'agent:get-state',
  AGENT_PAUSE: 'agent:pause',
  AGENT_RESUME: 'agent:resume',
  AGENT_EMERGENCY_STOP: 'agent:emergency-stop',
  AGENT_HISTORY: 'agent:history',

  // Browser
  BROWSER_SET_VISIBLE: 'browser:set-visible',
  BROWSER_SET_BOUNDS: 'browser:set-bounds',
  BROWSER_GET_TABS: 'browser:get-tabs',
  BROWSER_NAVIGATE: 'browser:navigate',
  BROWSER_NEW_TAB: 'browser:new-tab',
  BROWSER_CLOSE_TAB: 'browser:close-tab',
  BROWSER_SWITCH_TAB: 'browser:switch-tab',
  BROWSER_BACK: 'browser:back',
  BROWSER_FORWARD: 'browser:forward',
  BROWSER_RELOAD: 'browser:reload',
  BROWSER_SET_ZOOM: 'browser:set-zoom',
  BROWSER_FIND_IN_PAGE: 'browser:find-in-page',
  BROWSER_STOP_FIND: 'browser:stop-find',
  BROWSER_OPEN_EXTERNAL: 'browser:open-external',
  BROWSER_OPEN_MESH_LOGIN: 'browser:open-mesh-login',
  BROWSER_CLEAR_SESSION: 'browser:clear-session',

  // MESH Data
  MESH_GET_SNAPSHOT: 'mesh:get-snapshot',
  MESH_SYNC_NOW: 'mesh:sync-now',
  MESH_LAUNCH_MATERIAL: 'mesh:launch-material',

  // Automations
  AUTOMATIONS_LIST: 'automations:list',
  AUTOMATIONS_TOGGLE_PAUSE: 'automations:toggle-pause',
  AUTOMATIONS_DELETE: 'automations:delete',
  AUTOMATIONS_RUN_NOW: 'automations:run-now',

  // Events (Main -> Renderer)
  EVENT_AGENT_STATE: 'event:agent-state',
  EVENT_CHAT_STREAM: 'event:chat-stream',
  EVENT_CHAT_UPDATED: 'event:chat-updated',
  EVENT_BROWSER_TABS: 'event:browser-tabs',
  EVENT_BROWSER_FIND_RESULT: 'event:browser-find-result',
  EVENT_BROWSER_SHORTCUT: 'event:browser-shortcut',
  EVENT_MESH_UPDATED: 'event:mesh-updated',
  EVENT_AUTOMATIONS_UPDATED: 'event:automations-updated',
  EVENT_SETTINGS_UPDATED: 'event:settings-updated',
  EVENT_SOUND_ALERT: 'event:sound-alert',
  EVENT_NAVIGATE_SECTION: 'event:navigate-section',
} as const;

export interface ChatStreamDelta {
  chatId: string;
  messageId: string;
  delta: string;
  done: boolean;
}

export interface ElectronBridgeApi {
  // App & Settings
  getSettings(): Promise<AppSettings>;
  updateSettings(next: AppSettings): Promise<AppSettings>;
  getApiKeyStatus(): Promise<ApiKeyStatus>;
  saveApiKey(apiKey: string): Promise<ApiKeyStatus>;
  deleteApiKey(): Promise<ApiKeyStatus>;
  testApiKey(): Promise<ApiKeyStatus>;
  listModels(): Promise<ModelInfo[]>;
  exportDiagnostics(): Promise<{ savedPath: string | null }>;
  wipeAllData(): Promise<{ ok: boolean }>;
  pickAudioFile(): Promise<{ path: string | null }>;
  testSound(kind: 'normal' | 'urgent'): Promise<void>;
  stopUrgentSound(): Promise<void>;
  focusMainWindow(section?: NavSection): Promise<void>;
  quitApp(): Promise<void>;
  getAppVersion(): Promise<string>;

  // Chats & Agent
  listChats(): Promise<ChatThread[]>;
  createChat(title?: string): Promise<ChatThread>;
  renameChat(chatId: string, title: string): Promise<ChatThread>;
  togglePinChat(chatId: string): Promise<ChatThread>;
  deleteChat(chatId: string): Promise<{ ok: boolean }>;
  listMessages(chatId: string): Promise<ChatMessage[]>;
  sendCommand(chatId: string, text: string): Promise<{ ok: boolean; error?: string }>;
  getAgentState(): Promise<AgentRunState>;
  pauseAgent(): Promise<void>;
  resumeAgent(): Promise<void>;
  emergencyStopAgent(): Promise<void>;
  listRecentAgentEvents(limit?: number): Promise<AgentEvent[]>;

  // Browser
  setBrowserVisible(visible: boolean): Promise<void>;
  setBrowserBounds(bounds: BrowserBounds): Promise<void>;
  getBrowserTabs(): Promise<BrowserTabInfo[]>;
  navigateBrowser(url: string, tabId?: string): Promise<{ ok: boolean; error?: string }>;
  newBrowserTab(url?: string): Promise<BrowserTabInfo>;
  closeBrowserTab(tabId: string): Promise<void>;
  switchBrowserTab(tabId: string): Promise<void>;
  browserBack(): Promise<void>;
  browserForward(): Promise<void>;
  browserReload(): Promise<void>;
  setBrowserZoom(factor: number): Promise<{ zoomFactor: number }>;
  findInPage(text: string, forward?: boolean): Promise<void>;
  stopFindInPage(): Promise<void>;
  openExternalUrl(url?: string): Promise<{ ok: boolean }>;
  openMeshLogin(): Promise<void>;
  clearMeshSession(): Promise<{ ok: boolean }>;

  // MESH
  getMeshSnapshot(): Promise<MeshSnapshot>;
  syncMeshNow(section?: NavSection): Promise<MeshSnapshot>;
  launchMeshMaterial(params: {
    homeworkEntryId?: string;
    materialUuid?: string;
    selectedMode?: string;
    fallbackUrl?: string;
  }): Promise<{ ok: boolean; url?: string; error?: string }>;

  // Automations
  listAutomations(): Promise<AutomationRule[]>;
  togglePauseAutomation(id: string): Promise<AutomationRule | null>;
  deleteAutomation(id: string): Promise<{ ok: boolean }>;
  runAutomationNow(id: string): Promise<{ ok: boolean; error?: string }>;

  // Subscriptions
  onAgentState(cb: (state: AgentRunState) => void): () => void;
  onChatStream(cb: (delta: ChatStreamDelta) => void): () => void;
  onChatUpdated(cb: (chatId: string) => void): () => void;
  onBrowserTabs(cb: (tabs: BrowserTabInfo[]) => void): () => void;
  onBrowserFindResult(cb: (res: { activeMatchOrdinal: number; matches: number }) => void): () => void;
  onBrowserShortcut(cb: (action: 'focus-url' | 'toggle-find') => void): () => void;
  onMeshUpdated(cb: (snapshot: MeshSnapshot) => void): () => void;
  onAutomationsUpdated(cb: (rules: AutomationRule[]) => void): () => void;
  onSettingsUpdated(cb: (settings: AppSettings) => void): () => void;
  onSoundAlert(cb: (payload: SoundAlertPayload) => void): () => void;
  onNavigateSection(cb: (section: NavSection) => void): () => void;
}
