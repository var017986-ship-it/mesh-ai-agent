import { describe, expect, it } from 'vitest';
import { computeNextRunAt, parseAutomationCommand } from '../../src/main/automations/scheduleParser';

describe('Automation Schedule Parser', () => {
  it('parses daily CDZ command immediately', () => {
    const res = parseAutomationCommand('Каждый день в 18:00 выполняй ЦДЗ по математике');
    expect(res.kind).toBe('create');
    if (res.kind === 'create') {
      expect(res.schedule.kind).toBe('daily');
      expect(res.schedule.time).toBe('18:00');
      expect(res.subjectFilter).toBe('Математика');
      expect(res.targetSite).toBe('uchebnik.mos.ru');
    }
  });

  it('parses weekday schedule', () => {
    const res = parseAutomationCommand('По будням в 17:30 проверяй новые задания в МЭШ');
    expect(res.kind).toBe('create');
    if (res.kind === 'create') {
      expect(res.schedule.kind).toBe('weekdays');
      expect(res.schedule.daysOfWeek).toEqual([1, 2, 3, 4, 5]);
      expect(res.schedule.time).toBe('17:30');
    }
  });

  it('parses management commands (list, pause, resume, cancel, reschedule)', () => {
    expect(parseAutomationCommand('Покажи все автоматизации').kind).toBe('list');
    expect(parseAutomationCommand('Поставь выполнение ЦДЗ на паузу').kind).toBe('pause');
    expect(parseAutomationCommand('Возобнови проверку заданий').kind).toBe('resume');
    expect(parseAutomationCommand('Отмени проверку заданий по пятницам').kind).toBe('cancel');

    const resched = parseAutomationCommand('Перенеси автоматизацию на 19:15');
    expect(resched.kind).toBe('reschedule');
    if (resched.kind === 'reschedule') {
      expect(resched.newTime).toBe('19:15');
    }
  });

  it('computes accurate nextRunAt timestamp', () => {
    const now = new Date(2026, 11, 1, 16, 0, 0); // Tuesday 16:00
    const nextSameDay = computeNextRunAt(
      {
        kind: 'weekdays',
        time: '18:00',
        daysOfWeek: [1, 2, 3, 4, 5],
        timezone: 'Europe/Moscow',
        humanLabel: 'По будням в 18:00',
      },
      now
    );
    expect(nextSameDay).not.toBeNull();
    const d = new Date(nextSameDay!);
    expect(d.getDate()).toBe(1);
    expect(d.getHours()).toBe(18);
    expect(d.getMinutes()).toBe(0);
  });

  it('does not treat one-off homework commands mentioning weekday and "по <subject>" as weekly automation', () => {
    expect(parseAutomationCommand('выполни мне цдз на пятницу по теории вероятности').kind).toBe('none');
    expect(parseAutomationCommand('помоги подготовиться на среду по алгебре').kind).toBe('none');
    expect(parseAutomationCommand('По пятницам в 18:00 выполняй ЦДЗ по алгебре').kind).toBe('create');
    expect(parseAutomationCommand('Каждую пятницу в 18:00 проверяй ЦДЗ').kind).toBe('create');
  });
});
