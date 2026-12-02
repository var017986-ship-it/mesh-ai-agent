import { Notification } from 'electron';
import type { AppSettings, NavSection, SoundAlertPayload } from '../../shared/types';

export interface NotificationEvent {
  title: string;
  body: string;
  importance: 'normal' | 'urgent';
  navigateSection?: NavSection;
}

export interface NotificationDispatcher {
  sendSoundAlert(payload: SoundAlertPayload): void;
  focusMainWindow(section?: NavSection): void;
  isMainWindowFocused(): boolean;
}

function isWithinQuietHours(startHHMM: string, endHHMM: string, now: Date): boolean {
  const [sh, sm] = startHHMM.split(':').map(Number);
  const [eh, em] = endHHMM.split(':').map(Number);
  if ([sh, sm, eh, em].some((n) => Number.isNaN(n))) return false;
  const cur = now.getHours() * 60 + now.getMinutes();
  const s = sh * 60 + sm;
  const e = eh * 60 + em;
  if (s <= e) return cur >= s && cur <= e;
  return cur >= s || cur <= e;
}

export class NotificationService {
  private readonly getSettings: () => AppSettings;
  private readonly dispatcher: NotificationDispatcher;

  constructor(getSettings: () => AppSettings, dispatcher: NotificationDispatcher) {
    this.getSettings = getSettings;
    this.dispatcher = dispatcher;
  }

  notify(event: NotificationEvent, now = new Date()): void {
    const settings = this.getSettings();
    const n = settings.notifications;

    if (n.onlyImportantEvents && event.importance !== 'urgent') {
      return;
    }

    const quietNow = n.quietHoursEnabled && isWithinQuietHours(n.quietHoursStart, n.quietHoursEnd, now);

    // Windows Toast
    if (n.windowsToastEnabled && Notification.isSupported()) {
      const toast = new Notification({
        title: event.title,
        body: event.body,
        silent: true, // We manage audio explicitly so user custom .wav/.mp3 & volume work reliably
      });
      toast.on('click', () => {
        this.dispatcher.focusMainWindow(event.navigateSection);
      });
      toast.show();
    }

    // Audio alert
    if (n.soundEnabled && !quietNow) {
      const isUrgent = event.importance === 'urgent';
      this.dispatcher.sendSoundAlert({
        kind: event.importance,
        title: event.title,
        body: event.body,
        repeat: isUrgent && n.repeatUrgentUntilFocused && !this.dispatcher.isMainWindowFocused(),
        customPath: isUrgent ? n.urgentSoundPath : n.normalSoundPath,
        volume: n.volume,
      });
    }
  }

  testSound(kind: 'normal' | 'urgent'): void {
    const n = this.getSettings().notifications;
    this.dispatcher.sendSoundAlert({
      kind,
      title: kind === 'urgent' ? 'Тест срочного сигнала' : 'Тест обычного сигнала',
      body: 'Проверка звукового уведомления',
      repeat: false,
      customPath: kind === 'urgent' ? n.urgentSoundPath : n.normalSoundPath,
      volume: n.volume,
    });
  }
}
