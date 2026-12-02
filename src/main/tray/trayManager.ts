import { app, Menu, nativeImage, Tray } from 'electron';

export interface TrayCallbacks {
  onOpen: () => void;
  onPauseAll: () => void;
  onEmergencyStop: () => void;
  onOpenSettings: () => void;
  onQuit: () => void;
}

function createTrayIcon(): Electron.NativeImage {
  // Crisp 16x16 indigo/blue square icon generated programmatically so tray works without external file dependencies
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
    <rect x="2" y="2" width="28" height="28" rx="8" fill="#2563EB"/>
    <path d="M9 22V10h3.2l3.8 6.4L19.8 10H23v12h-2.8v-7.2L16.7 20h-1.4l-3.5-5.2V22H9z" fill="#FFFFFF"/>
  </svg>`;
  const dataUrl = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
  return nativeImage.createFromDataURL(dataUrl).resize({ width: 16, height: 16 });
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
