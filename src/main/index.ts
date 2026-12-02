import path from 'node:path';
import { app, safeStorage } from 'electron';
import { IPC } from '../shared/ipc';
import { LocalDatabase } from './persistence/database';
import { SecretsService, type SecretCryptoBackend } from './secrets/secretsService';
import { PlusVibeClient } from './ai/plusVibeClient';
import { BrowserManager } from './browser/browserManager';
import { MOS_USER_AGENT } from './mesh/meshApiClient';
import { AgentOrchestrator } from './ai/agentOrchestrator';
import { SchedulerService } from './automations/schedulerService';
import { NotificationService } from './notifications/notificationService';
import { WindowManager } from './windows/windowManager';
import { applyWindowsAutostart, TrayManager } from './tray/trayManager';
import { registerIpcHandlers } from './ipc/registerIpc';

// Enforce single instance on Windows
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

const electronSafeStorageBackend: SecretCryptoBackend = {
  isAvailable: () => safeStorage.isEncryptionAvailable(),
  encrypt: (plainText: string) => safeStorage.encryptString(plainText),
  decrypt: (encrypted: Buffer) => safeStorage.decryptString(encrypted),
};

async function bootstrap(): Promise<void> {
  await app.whenReady();
  app.userAgentFallback = MOS_USER_AGENT;

  const userDataDir = app.getPath('userData');
  const db = new LocalDatabase({
    dbPath: path.join(userDataDir, 'mesh-ai-agent.sqlite'),
  });
  await db.init();

  const secrets = new SecretsService(userDataDir, electronSafeStorageBackend);
  const client = new PlusVibeClient();
  const browser = new BrowserManager();
  const initialSnapshot = db.getMeshSnapshot();
  browser.seedMeshProfileMeta({
    profileId: initialSnapshot.profileId,
    profileRole: initialSnapshot.profileRole,
    studentId: initialSnapshot.studentId,
  });

  const windows = new WindowManager({
    getSettings: () => db.getSettings(),
    onMainWindowReady: (win) => {
      browser.attachWindow(win);
    },
    onMainWindowFocus: () => {
      // Stop repeating urgent sound when user focuses main window
      windows.broadcast(IPC.EVENT_SOUND_ALERT, {
        kind: 'normal',
        title: '',
        body: '',
        repeat: false,
        customPath: null,
        volume: 0,
      });
    },
    onMainWindowBoundsRefresh: () => {
      browser.reapplyBounds();
    },
  });

  let autoSyncInFlight = false;
  browser.setListeners(
    (tabs) => {
      windows.broadcast(IPC.EVENT_BROWSER_TABS, tabs);
    },
    () => {
      if (autoSyncInFlight) return;
      autoSyncInFlight = true;
      void (async () => {
        try {
          const prev = db.getMeshSnapshot();
          const next = await browser.syncMeshSnapshot(prev);
          const saved = db.saveMeshSnapshot(next);
          windows.broadcast(IPC.EVENT_MESH_UPDATED, saved);
        } finally {
          autoSyncInFlight = false;
        }
      })();
    },
    (findRes) => {
      windows.broadcast(IPC.EVENT_BROWSER_FIND_RESULT, findRes);
    },
    (shortcut) => {
      windows.broadcast(IPC.EVENT_BROWSER_SHORTCUT, shortcut);
    }
  );

  const notifications = new NotificationService(() => db.getSettings(), {
    sendSoundAlert: (payload) => {
      windows.broadcast(IPC.EVENT_SOUND_ALERT, payload);
    },
    focusMainWindow: (section) => {
      windows.focusMainWindow(section);
    },
    isMainWindowFocused: () => windows.isMainWindowFocused(),
  });

  let tray: TrayManager | null = null;

  const orchestrator = new AgentOrchestrator({
    db,
    secrets,
    client,
    browser,
    notifications,
    listeners: {
      onStateChange: (state) => {
        windows.broadcast(IPC.EVENT_AGENT_STATE, state);
        windows.updateWidgetForAgentState(state);
        tray?.rebuildMenu(state.currentStepText || state.status);
      },
      onChatStream: (delta) => {
        windows.broadcast(IPC.EVENT_CHAT_STREAM, delta);
      },
      onChatUpdated: (chatId) => {
        windows.broadcast(IPC.EVENT_CHAT_UPDATED, chatId);
      },
      onAutomationsUpdated: (rules) => {
        windows.broadcast(IPC.EVENT_AUTOMATIONS_UPDATED, rules);
      },
      onMeshUpdated: (snapshot) => {
        windows.broadcast(IPC.EVENT_MESH_UPDATED, snapshot);
      },
    },
  });

  const scheduler = new SchedulerService(db, {
    onTriggerRule: async (rule) => {
      await orchestrator.runAutomationRule(rule);
    },
    onMissedRules: (missed) => {
      notifications.notify({
        title: 'Пропущенные автоматизации',
        body: `Пока приложение было закрыто, пропущено правил: ${missed.length}. Следующие запуски обновлены.`,
        importance: 'normal',
        navigateSection: 'automations',
      });
    },
    onRulesChanged: (rules) => {
      windows.broadcast(IPC.EVENT_AUTOMATIONS_UPDATED, rules);
    },
  });

  let isQuitting = false;
  const quitApp = () => {
    if (isQuitting) return;
    isQuitting = true;
    windows.setQuitting(true);
    orchestrator.emergencyStop();
    scheduler.stop();
    browser.destroyAll();
    tray?.destroy();
    windows.destroyAll();
    db.close();
    app.quit();
  };

  tray = new TrayManager({
    onOpen: () => windows.focusMainWindow(),
    onPauseAll: () => {
      orchestrator.pause();
      scheduler.pauseAll();
    },
    onEmergencyStop: () => orchestrator.emergencyStop(),
    onOpenSettings: () => windows.focusMainWindow('settings'),
    onQuit: quitApp,
  });
  tray.init();

  registerIpcHandlers({
    db,
    secrets,
    client,
    browser,
    orchestrator,
    scheduler,
    notifications,
    windows,
    onQuitRequested: quitApp,
  });

  const settings = db.getSettings();
  applyWindowsAutostart(settings.system.launchOnLogin);

  const startHidden = process.argv.includes('--hidden');
  windows.createMainWindow(startHidden);
  scheduler.start(20000);

  app.on('second-instance', () => {
    windows.focusMainWindow();
  });

  app.on('before-quit', () => {
    if (!isQuitting) {
      isQuitting = true;
      windows.setQuitting(true);
      scheduler.stop();
      db.close();
    }
  });

  app.on('window-all-closed', () => {
    if (isQuitting) return;
    // Keep alive in tray unless explicitly quitting
    if (!db.getSettings().system.minimizeToTray) {
      quitApp();
    }
  });
}

if (gotLock) {
  void bootstrap();
}
