import type { AutomationRule } from '../../shared/types';
import type { LocalDatabase } from '../persistence/database';
import { computeNextRunAt } from './scheduleParser';

export interface SchedulerCallbacks {
  onTriggerRule: (rule: AutomationRule) => Promise<void>;
  onMissedRules?: (rules: AutomationRule[]) => void;
  onRulesChanged?: (rules: AutomationRule[]) => void;
}

export class SchedulerService {
  private readonly db: LocalDatabase;
  private readonly callbacks: SchedulerCallbacks;
  private readonly nowProvider: () => Date;
  private timer: NodeJS.Timeout | null = null;
  private readonly runningIds = new Set<string>();
  private globalPaused = false;

  constructor(
    db: LocalDatabase,
    callbacks: SchedulerCallbacks,
    nowProvider: () => Date = () => new Date()
  ) {
    this.db = db;
    this.callbacks = callbacks;
    this.nowProvider = nowProvider;
  }

  start(pollIntervalMs = 20000): void {
    this.checkMissedRunsOnStartup();
    if (this.timer) {
      clearInterval(this.timer);
    }
    this.timer = setInterval(() => {
      void this.tick();
    }, pollIntervalMs);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  setGlobalPaused(paused: boolean): void {
    this.globalPaused = paused;
  }

  isGlobalPaused(): boolean {
    return this.globalPaused;
  }

  private checkMissedRunsOnStartup(): void {
    const now = this.nowProvider();
    const rules = this.db.listAutomations();
    const missed: AutomationRule[] = [];

    for (const rule of rules) {
      if (rule.status !== 'active' || !rule.nextRunAt) continue;
      const dueMs = new Date(rule.nextRunAt).getTime();
      // If scheduled run was more than 2 minutes ago while PC/app was closed
      if (dueMs < now.getTime() - 2 * 60 * 1000) {
        missed.push(rule);
        const nextRunAt = computeNextRunAt(rule.schedule, now);
        const updated: AutomationRule = {
          ...rule,
          nextRunAt,
          status: nextRunAt ? 'active' : 'completed',
          updatedAt: now.toISOString(),
        };
        this.db.upsertAutomation(updated);
      }
    }

    if (missed.length > 0) {
      this.callbacks.onMissedRules?.(missed);
      this.callbacks.onRulesChanged?.(this.db.listAutomations());
    }
  }

  async tick(): Promise<void> {
    if (this.globalPaused) return;
    const now = this.nowProvider();
    const rules = this.db.listAutomations();

    for (const rule of rules) {
      if (rule.status !== 'active' || !rule.nextRunAt) continue;
      if (this.runningIds.has(rule.id)) continue;

      const dueMs = new Date(rule.nextRunAt).getTime();
      if (dueMs <= now.getTime()) {
        await this.executeRule(rule);
      }
    }
  }

  async runNow(ruleId: string): Promise<{ ok: boolean; error?: string }> {
    const rule = this.db.listAutomations().find((r) => r.id === ruleId);
    if (!rule) {
      return { ok: false, error: 'Автоматизация не найдена' };
    }
    if (this.runningIds.has(rule.id)) {
      return { ok: false, error: 'Эта автоматизация уже выполняется' };
    }
    await this.executeRule(rule);
    return { ok: true };
  }

  private async executeRule(rule: AutomationRule): Promise<void> {
    this.runningIds.add(rule.id);
    const startedAt = this.nowProvider();
    const nextRunAt = computeNextRunAt(rule.schedule, startedAt);

    // Claim lock & advance nextRunAt immediately (idempotency)
    const claimed: AutomationRule = {
      ...rule,
      lastRunAt: startedAt.toISOString(),
      nextRunAt,
      lastError: null,
      status: rule.schedule.kind === 'once' ? 'completed' : rule.status,
      updatedAt: startedAt.toISOString(),
    };
    this.db.upsertAutomation(claimed);
    this.callbacks.onRulesChanged?.(this.db.listAutomations());

    try {
      await this.callbacks.onTriggerRule(claimed);
    } catch (err) {
      const failed: AutomationRule = {
        ...claimed,
        status: 'error',
        lastError: err instanceof Error ? err.message : String(err),
        updatedAt: this.nowProvider().toISOString(),
      };
      this.db.upsertAutomation(failed);
      this.callbacks.onRulesChanged?.(this.db.listAutomations());
    } finally {
      this.runningIds.delete(rule.id);
    }
  }

  togglePause(ruleId: string): AutomationRule | null {
    const rule = this.db.listAutomations().find((r) => r.id === ruleId);
    if (!rule) return null;
    const now = this.nowProvider();
    const nextStatus = rule.status === 'paused' ? 'active' : 'paused';
    const updated: AutomationRule = {
      ...rule,
      status: nextStatus,
      nextRunAt: nextStatus === 'active' ? computeNextRunAt(rule.schedule, now) : rule.nextRunAt,
      updatedAt: now.toISOString(),
    };
    this.db.upsertAutomation(updated);
    this.callbacks.onRulesChanged?.(this.db.listAutomations());
    return updated;
  }

  pauseAll(): void {
    this.globalPaused = true;
    const now = this.nowProvider().toISOString();
    const rules = this.db.listAutomations();
    for (const r of rules) {
      if (r.status === 'active') {
        this.db.upsertAutomation({ ...r, status: 'paused', updatedAt: now });
      }
    }
    this.callbacks.onRulesChanged?.(this.db.listAutomations());
  }
}
