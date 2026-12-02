import { app, Menu, nativeImage, Tray } from 'electron';

export interface TrayCallbacks {
  onOpen: () => void;
  onPauseAll: () => void;
  onEmergencyStop: () => void;
  onOpenSettings: () => void;
  onQuit: () => void;
}

// 32x32 PNG icon (Windows Tray does not rasterize data:image/svg+xml; PNG works reliably across DPI scales)
const TRAY_ICON_PNG_BASE64 =
  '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';

function createTrayIcon(): Electron.NativeImage {
  return nativeImage.createFromDataURL(`data:image/png;base64,${TRAY_ICON_PNG_BASE64}`);
}

export class TrayManager {
  private tray: Tray | null = null;
  private readonly callbacks: TrayCallbacks;

  constructor(callbacks: TrayCallbacks) {
    this.callbacks = callbacks;
  }

  init(): void {
    if (this.tray) return;
    this.tray = new Tray(createTrayIcon());
    this.tray.setToolTip('МЭШ AI Agent — работает в фоне');
    this.tray.on('double-click', () => {
      this.callbacks.onOpen();
    });
    this.rebuildMenu('Готов к работе');
  }

  rebuildMenu(statusLabel: string): void {
    if (!this.tray) return;
    const menu = Menu.buildFromTemplate([
      { label: `МЭШ AI Agent — ${statusLabel}`, enabled: false },
      { type: 'separator' },
      { label: 'Открыть приложение', click: () => this.callbacks.onOpen() },
      { label: 'Пауза всех задач', click: () => this.callbacks.onPauseAll() },
      { label: 'Остановить ИИ', click: () => this.callbacks.onEmergencyStop() },
      { label: 'Настройки', click: () => this.callbacks.onOpenSettings() },
      { type: 'separator' },
      { label: 'Выйти из приложения', click: () => this.callbacks.onQuit() },
    ]);
    this.tray.setContextMenu(menu);
  }

  destroy(): void {
    if (this.tray) {
      this.tray.destroy();
      this.tray = null;
    }
  }
}

export function applyWindowsAutostart(enabled: boolean): void {
  if (process.platform !== 'win32') return;
  try {
    app.setLoginItemSettings({
      openAtLogin: enabled,
      args: ['--hidden'],
    });
  } catch {
    // In dev mode without packaged exe this may fail silently
  }
}
