import { z } from 'zod';

export const navSectionSchema = z.enum([
  'diary',
  'schedule',
  'grades',
  'tasks',
  'textbooks',
  'browser',
  'automations',
  'settings',
]);

export const agentModeSchema = z.enum(['safe', 'autonomous']);

export const autonomousPermissionsSchema = z.object({
  allowAutoSubmit: z.boolean(),
  allowedSites: z.array(z.string().trim().min(1).max(200)).max(50),
  allowedSubjects: z.array(z.string().trim().min(1).max(100)).max(50),
  allowedHoursEnabled: z.boolean(),
  allowedHoursStart: z.string().regex(/^\d{2}:\d{2}$/),
  allowedHoursEnd: z.string().regex(/^\d{2}:\d{2}$/),
  confirmAssessments: z.boolean(),
});

export const notificationSettingsSchema = z.object({
  windowsToastEnabled: z.boolean(),
  soundEnabled: z.boolean(),
  volume: z.number().min(0).max(1),
  onlyImportantEvents: z.boolean(),
  repeatUrgentUntilFocused: z.boolean(),
  respectDoNotDisturb: z.boolean(),
  quietHoursEnabled: z.boolean(),
  quietHoursStart: z.string().regex(/^\d{2}:\d{2}$/),
  quietHoursEnd: z.string().regex(/^\d{2}:\d{2}$/),
  normalSoundPath: z.string().max(1024).nullable(),
  urgentSoundPath: z.string().max(1024).nullable(),
});

export const systemSettingsSchema = z.object({
  launchOnLogin: z.boolean(),
  minimizeToTray: z.boolean(),
  showFloatingWidget: z.boolean(),
  disclosureAccepted: z.boolean(),
});

export const apiSettingsSchema = z.object({
  baseUrl: z
    .string()
    .trim()
    .url()
    .refine((u) => u.startsWith('https://') || u.startsWith('http://127.0.0.1') || u.startsWith('http://localhost'), {
      message: 'Разрешены только HTTPS-адреса API',
    }),
  model: z.string().trim().min(1).max(150),
  reasoningEffort: z.enum(['none', 'minimal', 'low', 'medium', 'high', 'xhigh']),
  recentModels: z.array(z.string().max(150)).max(20).optional().default([]),
  favoriteModels: z.array(z.string().max(150)).max(50).optional().default([]),
});

export const appSettingsSchema = z.object({
  mode: agentModeSchema,
  autonomousWarningAccepted: z.boolean(),
  autonomousPermissions: autonomousPermissionsSchema,
  api: apiSettingsSchema,
  notifications: notificationSettingsSchema,
  system: systemSettingsSchema,
});

export const browserBoundsSchema = z.object({
  x: z.number().int().min(0),
  y: z.number().int().min(0),
  width: z.number().int().min(0),
  height: z.number().int().min(0),
});

export const sendMessageInputSchema = z.object({
  chatId: z.string().min(1).max(100),
  text: z.string().trim().min(1).max(16000),
});

export const createChatInputSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
});

export const renameChatInputSchema = z.object({
  chatId: z.string().min(1).max(100),
  title: z.string().trim().min(1).max(120),
});

export const apiKeyInputSchema = z.object({
  apiKey: z.string().trim().min(6).max(500),
});

export const navigateUrlSchema = z.object({
  url: z.string().trim().min(1).max(2048),
  tabId: z.string().min(1).max(100).optional(),
});

export const launchMaterialSchema = z.object({
  homeworkEntryId: z.string().max(120).optional(),
  materialUuid: z.string().max(120).optional(),
  selectedMode: z.string().max(80).optional(),
  fallbackUrl: z.string().max(2048).optional(),
});

export const automationActionInputSchema = z.object({
  id: z.string().min(1).max(100),
});

export const updateAutomationTimeSchema = z.object({
  id: z.string().min(1).max(100),
  time: z.string().regex(/^\d{2}:\d{2}$/),
});

export const browserToolCallSchema = z.discriminatedUnion('tool', [
  z.object({
    tool: z.literal('navigate'),
    url: z.string().trim().min(1).max(2048),
  }),
  z.object({ tool: z.literal('back') }),
  z.object({ tool: z.literal('forward') }),
  z.object({ tool: z.literal('reload') }),
  z.object({ tool: z.literal('listTabs') }),
  z.object({
    tool: z.literal('switchTab'),
    tabId: z.string().min(1).max(100),
  }),
  z.object({
    tool: z.literal('newTab'),
    url: z.string().trim().min(1).max(2048).optional(),
  }),
  z.object({
    tool: z.literal('closeTab'),
    tabId: z.string().min(1).max(100),
  }),
  z.object({ tool: z.literal('inspectPage') }),
  z.object({
    tool: z.literal('click'),
    elementIndex: z.number().int().min(0).max(500).optional(),
    selector: z.string().max(400).optional(),
    description: z.string().max(300).optional(),
  }),
  z.object({
    tool: z.literal('type'),
    elementIndex: z.number().int().min(0).max(500).optional(),
    selector: z.string().max(400).optional(),
    text: z.string().max(4000),
    clearFirst: z.boolean().optional(),
  }),
  z.object({
    tool: z.literal('scroll'),
    direction: z.enum(['down', 'up', 'top', 'bottom']),
    amount: z.number().int().min(100).max(3000).optional(),
  }),
  z.object({ tool: z.literal('screenshot') }),
  z.object({
    tool: z.literal('wait'),
    ms: z.number().int().min(200).max(10000),
  }),
]);

export type BrowserToolCall = z.infer<typeof browserToolCallSchema>;
