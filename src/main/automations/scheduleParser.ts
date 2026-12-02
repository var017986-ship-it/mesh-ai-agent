import type { AutomationSchedule } from '../../shared/types';

export type ParsedAutomationIntent =
  | {
      kind: 'create';
      name: string;
      command: string;
      schedule: AutomationSchedule;
      targetSite: string;
      subjectFilter: string | null;
    }
  | { kind: 'list' }
  | { kind: 'pause'; query: string }
  | { kind: 'resume'; query: string }
  | { kind: 'cancel'; query: string }
  | { kind: 'reschedule'; query: string; newTime: string }
  | { kind: 'ambiguous'; reason: string }
  | { kind: 'none' };

const DAY_PATTERNS: Array<{ regex: RegExp; day: number; label: string }> = [
  { regex: /воскресень[еяю]|(?:^|[^\p{L}])вс(?:$|[^\p{L}])/iu, day: 0, label: 'воскресенье' },
  { regex: /понедельник[ауе]?|(?:^|[^\p{L}])пн(?:$|[^\p{L}])/iu, day: 1, label: 'понедельник' },
  { regex: /вторник[ауе]?|(?:^|[^\p{L}])вт(?:$|[^\p{L}])/iu, day: 2, label: 'вторник' },
  { regex: /сред[ауеы]|(?:^|[^\p{L}])ср(?:$|[^\p{L}])/iu, day: 3, label: 'среду' },
  { regex: /четверг[ауе]?|(?:^|[^\p{L}])чт(?:$|[^\p{L}])/iu, day: 4, label: 'четверг' },
  { regex: /пятниц[ауеы]|(?:^|[^\p{L}])пт(?:$|[^\p{L}])/iu, day: 5, label: 'пятницу' },
  { regex: /суббот[ауеы]|(?:^|[^\p{L}])сб(?:$|[^\p{L}])/iu, day: 6, label: 'субботу' },
];

const SUBJECT_PATTERNS: Array<{ regex: RegExp; name: string }> = [
  { regex: /математик[аеиу]|алгебр[аеыу]|геометри[ияю]/i, name: 'Математика' },
  { regex: /русск(ий|ому|ого)/i, name: 'Русский язык' },
  { regex: /литератур[аеыу]/i, name: 'Литература' },
  { regex: /английск(ий|ому|ого)/i, name: 'Английский язык' },
  { regex: /физик[аеиу]/i, name: 'Физика' },
  { regex: /хими[ияю]/i, name: 'Химия' },
  { regex: /биологи[ияю]/i, name: 'Биология' },
  { regex: /истори[ияю]/i, name: 'История' },
  { regex: /обществознани[иею]/i, name: 'Обществознание' },
  { regex: /географи[ияю]/i, name: 'География' },
  { regex: /информатик[аеиу]/i, name: 'Информатика' },
];

function extractTime(text: string): string | null {
  const hhmm =
    text.match(/(?:^|[^\p{L}])в\s*([01]?\d|2[0-3]):([0-5]\d)\b/iu) ??
    text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  if (hhmm) {
    return `${hhmm[1].padStart(2, '0')}:${hhmm[2]}`;
  }
  const hourOnly = text.match(/(?:^|[^\p{L}])в\s*([01]?\d|2[0-3])(?:\s*(?:часов|часа|ч))?(?:$|[^\d:])/iu);
  if (hourOnly) {
    return `${hourOnly[1].padStart(2, '0')}:00`;
  }
  return null;
}

function extractSubject(text: string): string | null {
  for (const s of SUBJECT_PATTERNS) {
    if (s.regex.test(text)) {
      return s.name;
    }
  }
  return null;
}

function extractTargetSite(text: string): string {
  const urlMatch = text.match(/https?:\/\/([a-z0-9.-]+\.[a-z]{2,})/i);
  if (urlMatch) return urlMatch[1].toLowerCase();
  if (/учебник|цдз|uchebnik/i.test(text)) return 'uchebnik.mos.ru';
  return 'school.mos.ru';
}

export function getLocalTimezone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Moscow';
}

export function parseAutomationCommand(rawText: string, now = new Date()): ParsedAutomationIntent {
  const text = rawText.trim();
  const lower = text.toLowerCase();

  // Management commands first
  if (/(покажи|список|какие).*(автоматизац|расписани[яй] задач|правил)/i.test(lower)) {
    return { kind: 'list' };
  }

  if (/(поставь|поставьте).*(на паузу|пауз)/i.test(lower) || /приостанови.*(автоматизац|проверк|выполнен|цдз)/i.test(lower)) {
    return { kind: 'pause', query: text };
  }

  if (/(возобнови|продолжи|включи обратно).*(автоматизац|проверк|выполнен|цдз)/i.test(lower)) {
    return { kind: 'resume', query: text };
  }

  if (/(отмени|удали|выключи).*(автоматизац|проверк[уи] заданий|выполнени[ея] цдз|правило)/i.test(lower)) {
    return { kind: 'cancel', query: text };
  }

  if (/(перенеси|измени время|сдвинь).*(на\s*\d{1,2})/i.test(lower)) {
    const newTime = extractTime(text.replace(/(?:^|[^\p{L}])на\s+(\d)/iu, ' в $1'));
    if (newTime) {
      return { kind: 'reschedule', query: text, newTime };
    }
    return {
      kind: 'ambiguous',
      reason: 'Не удалось распознать новое время переноса. Укажите формат, например: «Перенеси на 19:00».',
    };
  }

  // Creation triggers
  const isDaily = /(каждый\s+день|ежедневно)/i.test(lower);
  const isWeekdays = /(по\s+будням|каждый\s+будний\s+день|в\s+будни)/i.test(lower);
  const isWeekends = /(по\s+выходным|в\s+выходные)/i.test(lower);
  const isWeeklyTrigger =
    /(?:кажд(?:ый|ую|ое|ые)|еженедельно)\s+/i.test(lower) ||
    /(?:^|[^\p{L}])по\s+(?:понедельник|вторник|сред|четверг|пятниц|суббот|воскресень|пн|вт|ср|чт|пт|сб|вс)/iu.test(lower);
  const isTomorrow = /(?:^|[^\p{L}])завтра(?:$|[^\p{L}])/iu.test(lower) && /(?:^|[^\p{L}])в\s*\d{1,2}/iu.test(lower);

  const matchedDays = DAY_PATTERNS.filter((d) => d.regex.test(lower));

  const hasScheduleCue = isDaily || isWeekdays || isWeekends || (isWeeklyTrigger && matchedDays.length > 0) || isTomorrow;
  if (!hasScheduleCue) {
    return { kind: 'none' };
  }

  const time = extractTime(text) ?? '18:00';
  const timezone = getLocalTimezone();
  let schedule: AutomationSchedule;

  if (isWeekdays) {
    schedule = {
      kind: 'weekdays',
      time,
      daysOfWeek: [1, 2, 3, 4, 5],
      timezone,
      humanLabel: `По будням в ${time}`,
    };
  } else if (isWeekends) {
    schedule = {
      kind: 'weekends',
      time,
      daysOfWeek: [0, 6],
      timezone,
      humanLabel: `По выходным в ${time}`,
    };
  } else if (isDaily) {
    schedule = {
      kind: 'daily',
      time,
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      timezone,
      humanLabel: `Каждый день в ${time}`,
    };
  } else if (isTomorrow) {
    const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    const dateStr = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(
      tomorrow.getDate()
    ).padStart(2, '0')}`;
    schedule = {
      kind: 'once',
      time,
      daysOfWeek: [tomorrow.getDay()],
      date: dateStr,
      timezone,
      humanLabel: `Один раз ${dateStr} в ${time}`,
    };
  } else {
    const days = Array.from(new Set(matchedDays.map((d) => d.day))).sort((a, b) => a - b);
    const labels = matchedDays.map((d) => d.label).join(', ');
    schedule = {
      kind: 'weekly',
      time,
      daysOfWeek: days,
      timezone,
      humanLabel: `Еженедельно (${labels}) в ${time}`,
    };
  }

  const subjectFilter = extractSubject(text);
  const targetSite = extractTargetSite(text);

  // Build concise human title
  let name = 'Автоматическая задача';
  if (/цдз/i.test(lower)) {
    name = subjectFilter ? `ЦДЗ: ${subjectFilter}` : 'Выполнение ЦДЗ';
  } else if (/расписани/i.test(lower)) {
    name = 'Проверка расписания МЭШ';
  } else if (/оценк/i.test(lower)) {
    name = 'Проверка оценок МЭШ';
  } else if (/задани|дз|домашк/i.test(lower)) {
    name = subjectFilter ? `Задания: ${subjectFilter}` : 'Проверка заданий МЭШ';
  } else {
    name = text.length > 48 ? `${text.slice(0, 45)}...` : text;
  }

  return {
    kind: 'create',
    name,
    command: text,
    schedule,
    targetSite,
    subjectFilter,
  };
}

export function computeNextRunAt(schedule: AutomationSchedule, from = new Date()): string | null {
  const [hours, minutes] = schedule.time.split(':').map(Number);
  if (Number.isNaN(hours) || Number.isNaN(minutes)) {
    return null;
  }

  if (schedule.kind === 'once' && schedule.date) {
    const [y, m, d] = schedule.date.split('-').map(Number);
    const candidate = new Date(y, m - 1, d, hours, minutes, 0, 0);
    return candidate.getTime() > from.getTime() ? candidate.toISOString() : null;
  }

  const allowedDays =
    schedule.daysOfWeek.length > 0 ? new Set(schedule.daysOfWeek) : new Set([0, 1, 2, 3, 4, 5, 6]);

  for (let offset = 0; offset <= 8; offset++) {
    const candidate = new Date(
      from.getFullYear(),
      from.getMonth(),
      from.getDate() + offset,
      hours,
      minutes,
      0,
      0
    );
    if (candidate.getTime() <= from.getTime()) {
      continue;
    }
    if (allowedDays.has(candidate.getDay())) {
      return candidate.toISOString();
    }
  }
  return null;
}
