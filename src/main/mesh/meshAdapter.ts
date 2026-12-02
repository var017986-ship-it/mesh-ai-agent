import crypto from 'node:crypto';
import type {
  MeshGradeItem,
  MeshScheduleItem,
  MeshSnapshot,
  MeshTaskItem,
  MeshTextbookItem,
} from '../../shared/types';

export interface RawMeshPageData {
  url: string;
  title: string;
  bodyText: string;
  isLoginPage: boolean;
  accountName: string | null;
  scheduleRows: Array<{
    date?: string;
    lessonNumber?: number;
    startTime?: string;
    endTime?: string;
    subject: string;
    room?: string;
    teacher?: string;
    topic?: string;
    homeworkSummary?: string;
  }>;
  gradeRows: Array<{
    date?: string;
    subject: string;
    value: string;
    weight?: number;
    comment?: string;
    workType?: string;
  }>;
  taskRows: Array<{
    subject: string;
    title: string;
    description?: string;
    dueDate?: string;
    isCdz?: boolean;
    status?: string;
    href?: string;
  }>;
  textbookRows: Array<{
    subject: string;
    title: string;
    author?: string;
    href?: string;
  }>;
}

function stableId(prefix: string, seed: string): string {
  return `${prefix}_${crypto.createHash('sha1').update(seed).digest('hex').slice(0, 12)}`;
}

function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
}

function normalizeTaskStatus(raw?: string): MeshTaskItem['status'] {
  const s = (raw ?? '').toLowerCase();
  if (/выполн|сдан|заверш|done|completed/.test(s)) return 'completed';
  if (/просроч|overdue/.test(s)) return 'overdue';
  if (/процесс|начат|progress/.test(s)) return 'in-progress';
  return 'pending';
}

export function isMeshHost(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return (
      host === 'school.mos.ru' ||
      host.endsWith('.school.mos.ru') ||
      host === 'uchebnik.mos.ru' ||
      host.endsWith('.uchebnik.mos.ru') ||
      host === 'mes.mos.ru' ||
      host.endsWith('.mes.mos.ru') ||
      host === 'dnevnik.mos.ru'
    );
  } catch {
    return false;
  }
}

/**
 * Fallback & primary text parser for real school.mos.ru visible text layout
 * (immune to hashed React CSS module class names).
 */
export function parseMeshVisibleText(bodyText: string, sourceUrl: string): {
  accountName: string | null;
  scheduleRows: RawMeshPageData['scheduleRows'];
  gradeRows: RawMeshPageData['gradeRows'];
  taskRows: RawMeshPageData['taskRows'];
} {
  const lines = bodyText
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l.length > 0);

  let accountName: string | null = null;
  for (let i = 0; i < Math.min(lines.length, 30); i++) {
    const inlineMatch = lines[i].match(/^([А-ЯЁA-Z][а-яёa-z]+(?:\s+[А-ЯЁA-Z][а-яёa-z]+)?)\s+(?:УЧАЩИЙСЯ|УЧЕНИК|РОДИТЕЛЬ)(?:$|[^\p{L}])/iu);
    if (inlineMatch) {
      accountName = inlineMatch[1].trim();
      break;
    }
    if (/^(УЧАЩИЙСЯ|УЧЕНИК|РОДИТЕЛЬ)$/i.test(lines[i]) && i > 0) {
      const prev = lines[i - 1];
      if (/^[А-ЯЁA-Z][а-яёa-z]+(?:\s+[А-ЯЁA-Z][а-яёa-z]+)?$/u.test(prev)) {
        accountName = prev;
        break;
      }
    }
  }

  const scheduleRows: RawMeshPageData['scheduleRows'] = [];
  const taskRows: RawMeshPageData['taskRows'] = [];
  const gradeRows: RawMeshPageData['gradeRows'] = [];

  // 1. Parse real school.mos.ru daily schedule blocks:
  // "1 урок 08:30 – 09:15 каб. № 304" -> next line is subject -> optional "Домашнее задание" lines
  const lessonHeaderRegex =
    /^(\d{1,2})\s*урок\s+(\d{1,2}:\d{2})\s*[–-]\s*(\d{1,2}:\d{2})(?:\s*(?:каб\.?\s*№?\s*|ауд\.?\s*)?(.+))?$/i;

  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(lessonHeaderRegex);
    if (!m) continue;

    const lessonNumber = Number(m[1]);
    const startTime = m[2];
    const endTime = m[3];
    const room = (m[4] ?? '').trim();

    let subject = '';
    const hwLines: string[] = [];
    let inHw = false;
    let topic = '';

    let j = i + 1;
    while (j < lines.length) {
      const line = lines[j];
      if (lessonHeaderRegex.test(line)) break;
      if (/^Перемена(?:$|[^\p{L}])/iu.test(line) || /^(Расписание|Задания|Оценки|Учёба|Школа)$/i.test(line)) {
        break;
      }

      if (!subject) {
        subject = line;
        j++;
        continue;
      }

      if (/^Домашнее задание(?:$|[^\p{L}])/iu.test(line)) {
        inHw = true;
        const rest = line.replace(/^Домашнее задание[:\s]*/i, '').trim();
        if (rest) hwLines.push(rest);
        j++;
        continue;
      }

      if (inHw) {
        hwLines.push(line);
      } else if (!topic && !/^\d{1,2}:\d{2}\s*[–-]\s*\d{1,2}:\d{2}$/.test(line)) {
        topic = line;
      }
      j++;
    }

    if (subject) {
      const homeworkSummary = hwLines.join(' ').trim();
      scheduleRows.push({
        lessonNumber,
        startTime,
        endTime,
        subject,
        room,
        topic,
        homeworkSummary,
      });

      if (homeworkSummary) {
        taskRows.push({
          subject,
          title: homeworkSummary.slice(0, 140),
          description: homeworkSummary,
          isCdz: /цдз|цифров|тест|uchebnik/i.test(homeworkSummary),
          href: sourceUrl,
        });
      }
    }
    i = j - 1;
  }

  // 2. Parse grades page text if on /marks or similar
  const isMarksView = /\/marks\b|\/grades\b|оценки/i.test(sourceUrl) || lines.some((l) => /Средний балл|По предметам|По дате/i.test(l));
  if (isMarksView) {
    const knownSubjectStart =
      /^(Алгебра|Геометрия|Математика|Русский язык|Литература|Английский язык|Иностранный язык|Физика|Химия|Биология|История|Обществознание|География|Информатика|Физическая культура|Физкультура|Музыка|ИЗО|Технология|Труд|ОБЖ|Основы безопасности|Вероятность и статистика|Немецкий язык|Французский язык|Китайский язык|Астрономия|Экономика|Право|Индивидуальный проект)/i;

    let currentSubject = '';
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (knownSubjectStart.test(line) && line.length <= 75) {
        currentSubject = line.replace(/\s+\d[.,]\d{1,2}$/, '').trim();
        // Check if grades are on the same line after subject
        const trailingMarks = line.slice(currentSubject.length).match(/\b([2-5])\b/g);
        if (trailingMarks) {
          for (const val of trailingMarks) {
            gradeRows.push({ subject: currentSubject, value: val, workType: 'Оценка МЭШ' });
          }
        }
        continue;
      }
      if (currentSubject) {
        // Standalone mark token or mark with weight e.g. "5", "4 2", "5₁"
        const exactMark = line.match(/^([2-5])(?:\s*([1-5]))?$/);
        if (exactMark) {
          gradeRows.push({
            subject: currentSubject,
            value: exactMark[1],
            weight: exactMark[2] ? Number(exactMark[2]) : 1,
            workType: 'Оценка МЭШ',
          });
        }
      }
    }
  }

  return { accountName, scheduleRows, gradeRows, taskRows };
}

function deduplicateById<T extends { id: string }>(items: T[]): T[] {
  const map = new Map<string, T>();
  for (const item of items) {
    map.set(item.id, item);
  }
  return Array.from(map.values());
}

export function normalizeMeshPageData(raw: RawMeshPageData, previous?: MeshSnapshot): MeshSnapshot {
  const nowIso = new Date().toISOString();
  const baseDate = todayIso();

  if (raw.isLoginPage) {
    return {
      connected: false,
      accountName: null,
      lastSyncedAt: previous?.lastSyncedAt ?? null,
      sourceUrl: raw.url,
      syncError: 'Сессия МЭШ не активна. Войдите вручную во встроенном браузере.',
      schedule: previous?.schedule ?? [],
      grades: previous?.grades ?? [],
      tasks: previous?.tasks ?? [],
      textbooks: previous?.textbooks ?? [],
    };
  }

  if (!isMeshHost(raw.url)) {
    return {
      connected: previous?.connected ?? false,
      accountName: previous?.accountName ?? null,
      lastSyncedAt: previous?.lastSyncedAt ?? null,
      sourceUrl: previous?.sourceUrl ?? raw.url,
      syncError: previous?.connected
        ? null
        : 'Откройте school.mos.ru или uchebnik.mos.ru во встроенном браузере для синхронизации.',
      schedule: previous?.schedule ?? [],
      grades: previous?.grades ?? [],
      tasks: previous?.tasks ?? [],
      textbooks: previous?.textbooks ?? [],
    };
  }

  const textParsed = parseMeshVisibleText(raw.bodyText || '', raw.url);
  const mergedRawSchedule = raw.scheduleRows.length > 0 ? raw.scheduleRows : textParsed.scheduleRows;
  const mergedRawGrades = raw.gradeRows.length > 0 ? raw.gradeRows : textParsed.gradeRows;
  const mergedRawTasks = [...raw.taskRows, ...textParsed.taskRows];

  const schedule: MeshScheduleItem[] = deduplicateById(
    mergedRawSchedule
      .filter((r) => r.subject.trim().length > 0)
      .map((r, idx) => {
        const date = r.date && /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date : baseDate;
        const lessonNumber = r.lessonNumber ?? idx + 1;
        return {
          id: stableId('sch', `${date}|${lessonNumber}|${r.subject}`),
          date,
          lessonNumber,
          startTime: r.startTime ?? '',
          endTime: r.endTime ?? '',
          subject: r.subject.trim(),
          room: (r.room ?? '').trim(),
          teacher: (r.teacher ?? '').trim(),
          topic: (r.topic ?? '').trim(),
          homeworkSummary: (r.homeworkSummary ?? '').trim(),
          sourceUrl: raw.url,
        };
      })
  );

  const grades: MeshGradeItem[] = deduplicateById(
    mergedRawGrades
      .filter((r) => r.subject.trim().length > 0 && r.value.trim().length > 0)
      .map((r, idx) => {
        const date = r.date && /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date : baseDate;
        return {
          id: stableId('grd', `${date}|${r.subject}|${r.value}|${r.comment ?? ''}|${idx}`),
          date,
          subject: r.subject.trim(),
          value: r.value.trim(),
          weight: typeof r.weight === 'number' && Number.isFinite(r.weight) ? r.weight : 1,
          comment: (r.comment ?? '').trim(),
          workType: (r.workType ?? 'Урок').trim(),
          sourceUrl: raw.url,
        };
      })
  );

  const tasks: MeshTaskItem[] = deduplicateById(
    mergedRawTasks
      .filter((r) => r.title.trim().length > 0)
      .map((r) => {
        const dueDate = r.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(r.dueDate) ? r.dueDate : baseDate;
        const isCdz = Boolean(r.isCdz || /цдз|цифровое|uchebnik\.mos\.ru/i.test(`${r.title} ${r.description ?? ''} ${r.href ?? ''}`));
        return {
          id: stableId('tsk', `${r.subject}|${r.title.slice(0, 80)}|${dueDate}`),
          subject: r.subject.trim() || 'Предмет',
          title: r.title.trim(),
          description: (r.description ?? '').trim(),
          dueDate,
          isCdz,
          status: normalizeTaskStatus(r.status),
          sourceUrl: r.href && r.href.startsWith('http') ? r.href : raw.url,
        };
      })
  );

  const textbooks: MeshTextbookItem[] = deduplicateById(
    raw.textbookRows
      .filter((r) => r.title.trim().length > 0)
      .map((r) => ({
        id: stableId('tbk', `${r.subject}|${r.title}`),
        subject: r.subject.trim() || 'Учебник',
        title: r.title.trim(),
        author: (r.author ?? '').trim(),
        url: r.href && r.href.startsWith('http') ? r.href : 'https://uchebnik.mos.ru',
      }))
  );

  const nextSchedule = schedule.length > 0 ? schedule : previous?.schedule ?? [];
  const nextGrades = grades.length > 0 ? grades : previous?.grades ?? [];
  const nextTasks = tasks.length > 0 ? tasks : previous?.tasks ?? [];
  const nextTextbooks = textbooks.length > 0 ? textbooks : previous?.textbooks ?? [];

  return {
    connected: true,
    accountName: raw.accountName || textParsed.accountName || previous?.accountName || 'Аккаунт МЭШ',
    lastSyncedAt: nowIso,
    sourceUrl: raw.url,
    syncError: null,
    schedule: nextSchedule,
    grades: nextGrades,
    tasks: nextTasks,
    textbooks: nextTextbooks,
  };
}

/**
 * Self-contained read-only DOM extraction snippet executed inside the user's logged-in
 * school.mos.ru / uchebnik.mos.ru tab. Never reads cookies, tokens, or password fields.
 */
export const MESH_DOM_EXTRACTOR_SCRIPT = `(() => {
  const url = window.location.href;
  const title = document.title || '';
  const bodyText = (document.body?.innerText || '').slice(0, 24000);
  const hasPasswordInput = Boolean(document.querySelector('input[type="password"]'));
  const isLoginHost = /login\\.mos\\.ru|esia\\.gosuslugi/i.test(window.location.hostname);
  const isLoginPage = isLoginHost || (hasPasswordInput && /войти|авторизац|логин/i.test(bodyText.slice(0, 1500)));

  // Find student name near "УЧАЩИЙСЯ" / "УЧЕНИК" / "РОДИТЕЛЬ" badge in header
  let accountName = null;
  const allSpans = Array.from(document.querySelectorAll('header span, header div, header p, [class*="header" i] span, [class*="profile" i] span'));
  for (const el of allSpans) {
    const t = (el.textContent || '').trim();
    if (/^(УЧАЩИЙСЯ|УЧЕНИК|РОДИТЕЛЬ)$/i.test(t) && el.parentElement) {
      const containerText = (el.parentElement.innerText || '').replace(t, '').replace(/\\s+/g, ' ').trim();
      if (containerText.length >= 2 && containerText.length <= 50) {
        accountName = containerText;
        break;
      }
      const prev = el.previousElementSibling?.textContent?.trim();
      if (prev && prev.length >= 2 && prev.length <= 50) {
        accountName = prev;
        break;
      }
    }
  }

  const scheduleRows = [];
  const gradeRows = [];
  const taskRows = [];
  const textbookRows = [];

  // Extract homework cards & CDZ links anywhere in DOM
  const seenTaskTitles = new Set();
  document.querySelectorAll('a[href*="uchebnik.mos.ru"], [data-testid*="homework"], [class*="Homework" i], [class*="homework" i]').forEach((el) => {
    const txt = (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim();
    if (txt.length < 4 || txt.length > 500) return;
    if (/^(Домашнее задание|Задания|Учёба)$/i.test(txt)) return;
    const link = el.tagName === 'A' ? el : el.querySelector('a[href]');
    const href = link ? link.href : url;
    const key = txt.slice(0, 80);
    if (seenTaskTitles.has(key)) return;
    seenTaskTitles.add(key);
    const subj = el.querySelector('h3, h4, strong, [class*="subject" i]')?.textContent?.trim() || 'Задание МЭШ';
    taskRows.push({
      subject: subj.slice(0, 60),
      title: txt.slice(0, 140),
      description: txt.slice(0, 320),
      isCdz: /цдз|цифров|uchebnik\\.mos\\.ru/i.test(txt + ' ' + href),
      href
    });
  });

  // Extract grades from structured tables or rows when on marks page
  if (/\\/marks|\\/grades/i.test(url) || /Средний балл|Оценки/i.test(title + ' ' + bodyText.slice(0, 500))) {
    document.querySelectorAll('tr, [role="row"], [class*="subject" i]').forEach((row) => {
      const txt = (row.innerText || '').trim();
      if (txt.length < 4 || txt.length > 600) return;
      const lines = txt.split(/\\r?\\n/).map((s) => s.trim()).filter(Boolean);
      if (lines.length < 2) return;
      const firstLine = lines[0];
      if (firstLine.length < 3 || firstLine.length > 70 || /^\\d/.test(firstLine)) return;
      // Collect single-digit grades 2..5 in this row
      const marks = lines.slice(1).filter((l) => /^[2-5]([+-])?$/.test(l));
      for (const m of marks) {
        gradeRows.push({
          subject: firstLine,
          value: m,
          workType: 'Оценка МЭШ'
        });
      }
    });
  }

  // Extract library/textbooks on uchebnik.mos.ru
  if (/uchebnik\\.mos\\.ru/i.test(window.location.hostname)) {
    document.querySelectorAll('article, [class*="card" i], [class*="material" i]').forEach((el) => {
      const titleEl = el.querySelector('h2, h3, h4, [class*="title" i]');
      const link = el.querySelector('a[href]');
      const t = titleEl?.textContent?.trim();
      if (t && t.length > 3) {
        textbookRows.push({
          subject: 'Библиотека МЭШ',
          title: t.slice(0, 120),
          href: link ? link.href : url
        });
      }
    });
  }

  return {
    url,
    title,
    bodyText,
    isLoginPage,
    accountName,
    scheduleRows: scheduleRows.slice(0, 40),
    gradeRows: gradeRows.slice(0, 120),
    taskRows: taskRows.slice(0, 60),
    textbookRows: textbookRows.slice(0, 40)
  };
})()`;
