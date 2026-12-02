import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, screen } from 'electron';
import { IPC } from '../../shared/ipc';
import type { AgentRunState, AppSettings, NavSection } from '../../shared/types';

export class WindowManager {
  private mainWindow: BrowserWindow | null = null;
  private widgetWindow: BrowserWindow | null = null;
  private isQuitting = false;
  private getSettings: () => AppSettings;
  private onMainWindowReady?: (win: BrowserWindow) => void;
  private onMainWindowFocus?: () => void;
  private onMainWindowBoundsRefresh?: () => void;

  constructor(options: {
    getSettings: () => AppSettings;
    onMainWindowReady?: (win: BrowserWindow) => void;
    onMainWindowFocus?: () => void;
    onMainWindowBoundsRefresh?: () => void;
  }) {
    this.getSettings = options.getSettings;
    this.onMainWindowReady = options.onMainWindowReady;
    this.onMainWindowFocus = options.onMainWindowFocus;
    this.onMainWindowBoundsRefresh = options.onMainWindowBoundsRefresh;
  }

  setQuitting(quitting: boolean): void {
    this.isQuitting = quitting;
  }

  getMainWindow(): BrowserWindow | null {
    return this.mainWindow;
  }

  getWidgetWindow(): BrowserWindow | null {
    return this.widgetWindow;
  }

  createMainWindow(startHidden = false): BrowserWindow {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      return this.mainWindow;
    }

    const preloadPath = path.join(__dirname, '..', '..', 'preload', 'index.js');
    const iconCandidates = [
      path.join(app.getAppPath(), 'build', 'icon.png'),
      path.join(process.resourcesPath ?? '', 'icon.png'),
      path.join(__dirname, '..', '..', '..', 'build', 'icon.png'),
    ];
    const windowIconPath = iconCandidates.find((p) => p && fs.existsSync(p));

    const win = new BrowserWindow({
      width: 1420,
      height: 880,
      minWidth: 1080,
      minHeight: 680,
      show: !startHidden,
      backgroundColor: '#0B0D12',
      title: 'МЭШ AI Agent',
      icon: windowIconPath,
      autoHideMenuBar: true,
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        webSecurity: true,
      },
    });

    const devServerUrl = process.env.VITE_DEV_SERVER_URL;
    if (devServerUrl) {
      void win.loadURL(devServerUrl);
    } else {
      void win.loadFile(path.join(app.getAppPath(), 'dist', 'renderer', 'index.html'));
    }

    win.on('close', (event) => {
      if (!this.isQuitting && this.getSettings().system.minimizeToTray) {
        event.preventDefault();
        win.hide();
      }
    });

    win.on('focus', () => {
      this.onMainWindowFocus?.();
      this.onMainWindowBoundsRefresh?.();
    });

    const refreshBounds = () => {
      setTimeout(() => this.onMainWindowBoundsRefresh?.(), 60);
    };
    win.on('show', refreshBounds);
    win.on('restore', refreshBounds);
    win.on('maximize', refreshBounds);
    win.on('unmaximize', refreshBounds);

    win.on('closed', () => {
      this.mainWindow = null;
    });

    this.mainWindow = win;
    this.onMainWindowReady?.(win);
    return win;
  }

  focusMainWindow(section?: NavSection): void {
    const win = this.mainWindow ?? this.createMainWindow(false);
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    if (section) {
      win.webContents.send(IPC.EVENT_NAVIGATE_SECTION, section);
    }
    this.hideWidget();
  }

  isMainWindowFocused(): boolean {
    return Boolean(this.mainWindow && !this.mainWindow.isDestroyed() && this.mainWindow.isVisible() && this.mainWindow.isFocused());
  }

  createWidgetWindow(): BrowserWindow {
    if (this.widgetWindow && !this.widgetWindow.isDestroyed()) {
      return this.widgetWindow;
    }

    const preloadPath = path.join(__dirname, '..', '..', 'preload', 'index.js');
    const display = screen.getPrimaryDisplay();
    const width = 340;
    const height = 148;
    const x = display.workArea.x + display.workArea.width - width - 20;
    const y = display.workArea.y + display.workArea.height - height - 20;

    const widget = new BrowserWindow({
      width,
      height,
      x,
      y,
      frame: false,
      resizable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      show: false,
      backgroundColor: '#121620',
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    });

    const devServerUrl = process.env.VITE_DEV_SERVER_URL;
    if (devServerUrl) {
      void widget.loadURL(`${devServerUrl}/widget.html`);
    } else {
      void widget.loadFile(path.join(app.getAppPath(), 'dist', 'renderer', 'widget.html'));
    }

    widget.on('closed', () => {
      this.widgetWindow = null;
    });

    this.widgetWindow = widget;
    return widget;
  }

  updateWidgetForAgentState(state: AgentRunState): void {
    const settings = this.getSettings();
    const mainHiddenOrMinimized =
      !this.mainWindow ||
      this.mainWindow.isDestroyed() ||
      !this.mainWindow.isVisible() ||
      this.mainWindow.isMinimized();

    const isActiveStatus =
      state.status === 'planning' ||
      state.status === 'running' ||
      state.status === 'paused' ||
      state.status === 'waiting-user';

    if (settings.system.showFloatingWidget && mainHiddenOrMinimized && isActiveStatus) {
      const widget = this.createWidgetWindow();
      if (!widget.isVisible()) {
        widget.showInactive();
      }
      widget.webContents.send(IPC.EVENT_AGENT_STATE, state);
    } else if (this.widgetWindow && !this.widgetWindow.isDestroyed()) {
      this.widgetWindow.webContents.send(IPC.EVENT_AGENT_STATE, state);
      if (!isActiveStatus || !mainHiddenOrMinimized) {
        this.widgetWindow.hide();
      }
    }
  }

  hideWidget(): void {
    if (this.widgetWindow && !this.widgetWindow.isDestroyed()) {
      this.widgetWindow.hide();
    }
  }

  broadcast(channel: string, payload: unknown): void {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.webContents.send(channel, payload);
    }
    if (this.widgetWindow && !this.widgetWindow.isDestroyed()) {
      this.widgetWindow.webContents.send(channel, payload);
    }
  }

  destroyAll(): void {
    this.isQuitting = true;
    if (this.widgetWindow && !this.widgetWindow.isDestroyed()) {
      this.widgetWindow.destroy();
    }
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.destroy();
    }
  }
}
