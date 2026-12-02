import type { SoundAlertPayload } from '../../shared/types';

class AudioAlertController {
  private repeatTimer: number | null = null;
  private activeAudio: HTMLAudioElement | null = null;
  private audioCtx: AudioContext | null = null;

  handleAlert(payload: SoundAlertPayload): void {
    this.stopRepeat();
    if (payload.volume <= 0) {
      return;
    }

    void this.playOnce(payload);

    if (payload.repeat) {
      this.repeatTimer = window.setInterval(() => {
        void this.playOnce(payload);
      }, 6500);
    }
  }

  stopRepeat(): void {
    if (this.repeatTimer !== null) {
      window.clearInterval(this.repeatTimer);
      this.repeatTimer = null;
    }
    if (this.activeAudio) {
      try {
        this.activeAudio.pause();
        this.activeAudio.currentTime = 0;
      } catch {
        // ignore
      }
      this.activeAudio = null;
    }
  }

  private async playOnce(payload: SoundAlertPayload): Promise<void> {
    if (payload.customPath) {
      try {
        const normalized = payload.customPath.replace(/\\/g, '/');
        const src = normalized.startsWith('file://') ? normalized : `file:///${encodeURI(normalized)}`;
        const audio = new Audio(src);
        audio.volume = Math.max(0, Math.min(1, payload.volume));
        this.activeAudio = audio;
        await audio.play();
        return;
      } catch {
        // Fallback to synthesized alert if custom file was deleted or unsupported
      }
    }
    this.playSynthTone(payload.kind, payload.volume);
  }

  private playSynthTone(kind: 'normal' | 'urgent', volume: number): void {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!this.audioCtx) {
        this.audioCtx = new AudioCtx();
      }
      const ctx = this.audioCtx;
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }

      const now = ctx.currentTime;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.connect(ctx.destination);

      const notes = kind === 'urgent' ? [784, 622, 784] : [523.25, 659.25];
      const step = kind === 'urgent' ? 0.16 : 0.14;
      const peak = Math.max(0.05, Math.min(0.6, volume * 0.45));

      notes.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        osc.type = kind === 'urgent' ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(freq, now + i * step);
        osc.connect(gain);

        const t0 = now + i * step;
        gain.gain.exponentialRampToValueAtTime(peak, t0 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, t0 + step - 0.01);

        osc.start(t0);
        osc.stop(t0 + step);
      });
    } catch {
      // Ignore if audio context unavailable
    }
  }
}

export const audioAlertController = new AudioAlertController();
