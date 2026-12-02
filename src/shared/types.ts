export type NavSection =
  | 'diary'
  | 'schedule'
  | 'grades'
  | 'tasks'
  | 'textbooks'
  | 'browser'
  | 'automations'
  | 'settings';

export type AgentMode = 'safe' | 'autonomous';

export type AgentStatus =
  | 'idle'
  | 'planning'
  | 'running'
  | 'paused'
  | 'waiting-user'
  | 'error'
  | 'completed';

export type ActionCategory =
  | 'read'
  | 'navigate'
  | 'input'
  | 'submit'
  | 'account-change'
  | 'destructive'
  | 'payment'
  | 'auth';

export interface AutonomousPermissions {
  allowAutoSubmit: boolean;
  allowedSites: string[];
  allowedSubjects: string[];
  allowedHoursEnabled: boolean;
  allowedHoursStart: string; // HH:mm
  allowedHoursEnd: string; // HH:mm
  confirmAssessments: boolean;
}

export interface NotificationSettings {
  windowsToastEnabled: boolean;
  soundEnabled: boolean;
  volume: number; // 0..1
  onlyImportantEvents: boolean;
  repeatUrgentUntilFocused: boolean;
  respectDoNotDisturb: boolean;
  quietHoursEnabled: boolean;
  quietHoursStart: string;
  quietHoursEnd: string;
  normalSoundPath: string | null;
  urgentSoundPath: string | null;
}

export interface SystemSettings {
  launchOnLogin: boolean;
  minimizeToTray: boolean;
  showFloatingWidget: boolean;
  disclosureAccepted: boolean;
}

export interface ApiSettings {
  baseUrl: string;
  model: string;
  reasoningEffort: 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';
  recentModels: string[];
  favoriteModels: string[];
}

export interface AppSettings {
  mode: AgentMode;
  autonomousWarningAccepted: boolean;
  autonomousPermissions: AutonomousPermissions;
  api: ApiSettings;
  notifications: NotificationSettings;
  system: SystemSettings;
}

export const DEFAULT_SETTINGS: AppSettings = {
  mode: 'safe',
  autonomousWarningAccepted: false,
  autonomousPermissions: {
    allowAutoSubmit: false,
    allowedSites: ['school.mos.ru', 'uchebnik.mos.ru', 'mes.mos.ru'],
    allowedSubjects: [],
    allowedHoursEnabled: false,
    allowedHoursStart: '08:00',
    allowedHoursEnd: '22:00',
    confirmAssessments: true,
  },
  api: {
    baseUrl: 'https://plusvibeapi.ru/v1',
    model: 'gpt-5.4-mini',
    reasoningEffort: 'none',
    recentModels: ['gpt-5.4-mini'],
    favoriteModels: [],
  },
  notifications: {
    windowsToastEnabled: true,
    soundEnabled: true,
    volume: 0.75,
    onlyImportantEvents: false,
    repeatUrgentUntilFocused: true,
    respectDoNotDisturb: true,
    quietHoursEnabled: false,
    quietHoursStart: '23:00',
    quietHoursEnd: '07:00',
    normalSoundPath: null,
    urgentSoundPath: null,
  },
  system: {
    launchOnLogin: false,
    minimizeToTray: true,
    showFloatingWidget: true,
    disclosureAccepted: false,
  },
};

export interface ChatThread {
  id: string;
  title: string;
  pinned: boolean;
  lastActivityAt: string;
  createdAt: string;
  lastTaskSummary?: string | null;
}

export interface BrowserSubagentHostFacts {
  visitedDomains: string[];
  visitedUrls: string[];
  latestScreenshot: string | null;
  blockedByPolicy: string[];
  waitingUserReason: string | null;
  stepsCount: number;
}

export interface ActiveSubagentState {
  goal: string;
  currentAction: string;
  visitedDomains: string[];
  stepCount: number;
}

export interface MessageAttachment {
  type: 'screenshot' | 'automation-card' | 'policy-block' | 'waiting-user' | 'browser-subagent';
  title?: string;
  dataUrl?: string;
  automationId?: string;
  automationRule?: AutomationRule;
  url?: string;
  reason?: string;
  outcome?: string;
  hostFacts?: BrowserSubagentHostFacts;
}

export interface ChatMessage {
  id: string;
  chatId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  createdAt: string;
  attachments?: MessageAttachment[];
}

export interface BrowserTabInfo {
  id: string;
  title: string;
  url: string;
  active: boolean;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  isMesh: boolean;
  favicon?: string | null;
  errorText?: string | null;
  zoomFactor?: number;
}

export interface BrowserBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BrowserElementMeta {
  index: number;
  tag: string;
  type: string;
  role: string;
  text: string;
  ariaLabel: string;
  placeholder: string;
  name: string;
  href: string;
  selector: string;
  isSubmitLike: boolean;
  isPasswordLike: boolean;
  disabled: boolean;
}

export interface PageInspection {
  url: string;
  domain: string;
  title: string;
  visibleText: string;
  elements: BrowserElementMeta[];
  hasCaptcha: boolean;
  hasAuthWall: boolean;
  hasSmsOr2FA: boolean;
  isAssessmentPage: boolean;
  detectedSubject?: string;
}

export interface MeshScheduleItem {
  id: string;
  date: string; // YYYY-MM-DD
  lessonNumber: number;
  startTime: string;
  endTime: string;
  subject: string;
  room: string;
  teacher: string;
  topic: string;
  homeworkSummary: string;
  sourceUrl: string;
}

export interface MeshGradeItem {
  id: string;
  date: string;
  subject: string;
  value: string;
  weight: number;
  comment: string;
  workType: string;
  sourceUrl: string;
}

export interface MeshTaskItem {
  id: string;
  subject: string;
  title: string;
  description: string;
  dueDate: string;
  isCdz: boolean;
  status: 'pending' | 'in-progress' | 'completed' | 'overdue';
  sourceUrl: string;
  homeworkEntryId?: string;
  materialUuid?: string;
  selectedMode?: string;
}

export interface MeshTextbookItem {
  id: string;
  subject: string;
  title: string;
  author: string;
  url: string;
}

export interface MeshSnapshot {
  connected: boolean;
  accountName: string | null;
  lastSyncedAt: string | null;
  sourceUrl: string | null;
  syncError: string | null;
  studentId?: string | null;
  profileId?: string | null;
  profileRole?: string | null;
  className?: string | null;
  schoolName?: string | null;
  schedule: MeshScheduleItem[];
  grades: MeshGradeItem[];
  tasks: MeshTaskItem[];
  textbooks: MeshTextbookItem[];
}

export type AutomationScheduleKind = 'daily' | 'weekdays' | 'weekends' | 'weekly' | 'once';

export interface AutomationSchedule {
  kind: AutomationScheduleKind;
  time: string; // HH:mm
  daysOfWeek: number[]; // 0=Sun..6=Sat
  date?: string; // YYYY-MM-DD for 'once'
  timezone: string;
  humanLabel: string;
}

export type AutomationStatus = 'active' | 'paused' | 'error' | 'completed';

export interface AutomationRule {
  id: string;
  name: string;
  command: string;
  schedule: AutomationSchedule;
  targetSite: string;
  subjectFilter: string | null;
  status: AutomationStatus;
  lastRunAt: string | null;
  nextRunAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AgentStep {
  id: string;
  title: string;
  status: 'pending' | 'active' | 'done' | 'blocked' | 'waiting' | 'error';
  detail?: string;
}

export type AgentEventKind =
  | 'plan'
  | 'tool-start'
  | 'tool-result'
  | 'policy-block'
  | 'waiting-user'
  | 'error'
  | 'complete';

export interface AgentEvent {
  id: string;
  runId: string;
  timestamp: string;
  kind: AgentEventKind;
  tool?: string;
  site?: string;
  summary: string;
  sensitive: boolean;
}

export interface AgentRunState {
  runId: string | null;
  chatId: string | null;
  automationId: string | null;
  status: AgentStatus;
  goal: string;
  currentStepText: string;
  activeSite: string | null;
  steps: AgentStep[];
  events: AgentEvent[];
  latestScreenshot: string | null;
  waitingReason: string | null;
  errorMessage: string | null;
  activeSubagent?: ActiveSubagentState | null;
  startedAt: string | null;
  updatedAt: string | null;
}

export interface ApiKeyStatus {
  hasKey: boolean;
  maskedHint: string | null;
  connected: boolean;
  balanceRub: number | null;
  lastCheckedAt: string | null;
  lastError: string | null;
}

export interface ModelInfo {
  id: string;
  ownedBy?: string;
}

export interface SoundAlertPayload {
  kind: 'normal' | 'urgent';
  title: string;
  body: string;
  repeat: boolean;
  customPath: string | null;
  volume: number;
}
