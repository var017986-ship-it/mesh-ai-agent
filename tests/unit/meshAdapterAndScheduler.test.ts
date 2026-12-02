import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { normalizeMeshPageData } from '../../src/main/mesh/meshAdapter';
import { LocalDatabase } from '../../src/main/persistence/database';
import { SchedulerService } from '../../src/main/automations/schedulerService';
import type { AutomationRule } from '../../src/shared/types';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('MeshAdapter & SchedulerService', () => {
  it('marks unauthenticated login pages as disconnected', () => {
    const snapshot = normalizeMeshPageData({
      url: 'https://login.mos.ru/sps/login',
      title: 'Вход mos.ru',
      bodyText: 'Введите пароль',
      isLoginPage: true,
      accountName: null,
      scheduleRows: [],
      gradeRows: [],
      taskRows: [],
      textbookRows: [],
    });

    expect(snapshot.connected).toBe(false);
    expect(snapshot.syncError).toContain('Войдите вручную');
  });

  it('normalizes MESH schedule, grades, and CDZ tasks cleanly', () => {
    const snapshot = normalizeMeshPageData({
      url: 'https://school.mos.ru/diary/schedules',
      title: 'Дневник МЭШ',
      bodyText: 'Расписание',
      isLoginPage: false,
      accountName: 'Иван Иванов',
      scheduleRows: [{ lessonNumber: 1, startTime: '08:30', endTime: '09:15', subject: 'Алгебра' }],
      gradeRows: [{ subject: 'Алгебра', value: '5', comment: 'Отлично' }],
      taskRows: [
        {
          subject: 'Алгебра',
          title: 'ЦДЗ: Квадратные уравнения',
          href: 'https://uchebnik.mos.ru/cdz/55',
        },
      ],
      textbookRows: [],
    });

    expect(snapshot.connected).toBe(true);
    expect(snapshot.accountName).toBe('Иван Иванов');
    expect(snapshot.schedule).toHaveLength(1);
    expect(snapshot.grades).toHaveLength(1);
    expect(snapshot.tasks[0].isCdz).toBe(true);
  });

  it('parses real school.mos.ru daily schedule text layout with student name and homework', () => {
    const snapshot = normalizeMeshPageData({
      url: 'https://school.mos.ru/diary/schedules/day',
      title: 'Дневник МЭШ',
      bodyText: `
        МЭШ 5 Дневник
        Алексей
        УЧАЩИЙСЯ
        Мой дневник
        1 урок 08:30 – 09:15 каб. № 304
        Основы безопасности и защиты Родины
        Домашнее задание
        1.Тема №10«Современные молодёжные увлечения и опасности». 2. Изучить презентацию
        Перемена 10 минут
      `,
      isLoginPage: false,
      accountName: null,
      scheduleRows: [],
      gradeRows: [],
      taskRows: [],
      textbookRows: [],
    });

    expect(snapshot.connected).toBe(true);
    expect(snapshot.accountName).toBe('Алексей');
    expect(snapshot.schedule).toHaveLength(1);
    expect(snapshot.schedule[0].subject).toBe('Основы безопасности и защиты Родины');
    expect(snapshot.schedule[0].startTime).toBe('08:30');
    expect(snapshot.schedule[0].room).toBe('304');
    expect(snapshot.tasks).toHaveLength(1);
    expect(snapshot.tasks[0].title).toContain('Современные молодёжные увлечения');
  });

  it('triggers due automation rule once and advances nextRunAt', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mesh-sched-'));
    tempDirs.push(dir);

    const db = new LocalDatabase({ dbPath: path.join(dir, 'sched.sqlite') });
    await db.init();

    const now = new Date(2026, 11, 1, 18, 0, 5);
    const rule: AutomationRule = {
      id: 'aut_1',
      name: 'ЦДЗ каждый день',
      command: 'Каждый день в 18:00 выполняй ЦДЗ',
      schedule: {
        kind: 'daily',
        time: '18:00',
        daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        timezone: 'Europe/Moscow',
        humanLabel: 'Каждый день в 18:00',
      },
      targetSite: 'uchebnik.mos.ru',
      subjectFilter: null,
      status: 'active',
      lastRunAt: null,
      nextRunAt: new Date(2026, 11, 1, 18, 0, 0).toISOString(),
      lastError: null,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };
    db.upsertAutomation(rule);

    let triggered = 0;
    const scheduler = new SchedulerService(
      db,
      {
        onTriggerRule: async () => {
          triggered++;
        },
      },
      () => now
    );

    await scheduler.tick();
    await scheduler.tick(); // Second tick at same time must not double-trigger

    expect(triggered).toBe(1);
    const updated = db.listAutomations()[0];
    expect(updated.lastRunAt).not.toBeNull();
    expect(new Date(updated.nextRunAt!).getDate()).toBe(2);

    db.close();
  });
});
