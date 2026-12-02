import crypto from 'node:crypto';
import type { Session } from 'electron';
import type {
  MeshGradeItem,
  MeshScheduleItem,
  MeshSnapshot,
  MeshTaskItem,
} from '../../shared/types';

export interface MeshStudentProfile {
  studentId: string;
  personId: string;
  profileId: string;
  role: string;
  accountName: string;
  className: string;
  schoolName: string;
}

export interface ParsedHomeworksBundle {
  tasks: MeshTaskItem[];
  byLessonId: Map<string, string>;
  byDateSubject: Map<string, string>;
}

const MESH_BASE_URL = 'https://school.mos.ru';
const CHROME_VERSION =
  typeof process !== 'undefined' && process.versions?.chrome
    ? process.versions.chrome
    : '136.0.0.0';
export const MOS_USER_AGENT = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_VERSION} Safari/537.36`;

function stableId(prefix: string, seed: string): string {
  return `${prefix}_${crypto.createHash('sha1').update(seed).digest('hex').slice(0, 12)}`;
}

export function formatMoscowDate(offsetDays = 0, baseDate = new Date()): string {
  const shifted = new Date(baseDate.getTime() + offsetDays * 86_400_000);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Moscow',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(shifted);
  const year = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

function asRecord(val: unknown): Record<string, unknown> | null {
  return val && typeof val === 'object' && !Array.isArray(val) ? (val as Record<string, unknown>) : null;
}

function buildPersonName(obj: Record<string, unknown> | null): string {
  if (!obj) return '';
  const direct = String(obj.full_name ?? obj.fio ?? '').trim();
  if (direct) return direct;
  return [obj.last_name, obj.first_name, obj.middle_name]
    .map((x) => String(x ?? '').trim())
    .filter(Boolean)
    .join(' ');
}

function formatHHMM(val: unknown): string {
  if (!val) return '';
  const text = String(val).trim();
  if (text.includes('T')) return text.split('T')[1].slice(0, 5);
  if (text.includes(' ') && text.length > 10) return text.split(' ')[1].slice(0, 5);
  return text.slice(0, 5);
}

function extractTeacher(lessonObj: Record<string, unknown>, actObj: Record<string, unknown>): string {
  const direct = String(lessonObj.teacher_name ?? actObj.teacher_name ?? '').trim();
  if (direct) return direct;

  const teacher = lessonObj.teacher ?? actObj.teacher;
  if (typeof teacher === 'string' && teacher.trim()) return teacher.trim();
  const teacherRec = asRecord(teacher);
  if (teacherRec) return buildPersonName(teacherRec);

  const teachers = lessonObj.teachers ?? actObj.teachers;
  if (Array.isArray(teachers) && teachers.length > 0) {
    const first = teachers[0];
    if (typeof first === 'string') return first.trim();
    const firstRec = asRecord(first);
    if (firstRec) return buildPersonName(firstRec);
  }
  return '';
}

export function isCdzMaterial(opts: {
  url?: string;
  title?: string;
  materialType?: string;
  selectedMode?: string;
  actionName?: string;
}): boolean {
  const u = (opts.url ?? '').toLowerCase();
  const t = (opts.title ?? '').toLowerCase();
  const m = (opts.materialType ?? '').toLowerCase();
  const sm = (opts.selectedMode ?? '').toLowerCase().trim();
  const act = (opts.actionName ?? '').toLowerCase().trim();

  if (u.includes('/help/') || u.includes('/news/') || m === 'attachments') {
    return false;
  }

  const isExplicitTestType = [
    'test_spec_binding',
    'test_specification',
    'test_specifications',
    'cdz',
    'digital_homework',
    'game_app',
    'game_apps',
    'quiz',
  ].some((k) => m.includes(k));

  if (sm === 'learn' && !isExplicitTestType) {
    return false;
  }

  if (sm === 'execute' || ['выполн', 'пройт', 'решит'].some((k) => act.includes(k))) {
    return true;
  }
  if (isExplicitTestType) {
    return true;
  }
  if (
    ['/exam/challenge', '/exam/test', 'test_by_binding', 'app_player', 'composer', '/cdz', '/test'].some((k) =>
      u.includes(k)
    )
  ) {
    return true;
  }
  if (['цдз', 'цифровое домашнее', 'тест', 'тренаж'].some((k) => t.includes(k))) {
    return true;
  }
  return false;
}

export function isBlockedRawApiUrl(url: string): boolean {
  const lower = url.toLowerCase();
  if (!lower) return false;
  if (lower.includes('/api/launcher/')) return false;
  if (/\/cms\/materials\/[^/?#]+\/launch(\/|\?|$)/i.test(lower)) return false;
  return (
    /\/cms\//i.test(lower) ||
    /\/api\/(ej|family|mes)\//i.test(lower) ||
    /\.json(\?|$)/i.test(lower)
  );
}

function collectUrls(obj: unknown): string[] {
  const out: string[] = [];
  if (typeof obj === 'string') {
    if (obj.startsWith('http://') || obj.startsWith('https://')) {
      out.push(obj);
    }
  } else if (Array.isArray(obj)) {
    const ordered = [...obj].sort((a, b) => {
      const ta = String(asRecord(a)?.type ?? asRecord(a)?.url_type ?? '').toLowerCase();
      const tb = String(asRecord(b)?.type ?? asRecord(b)?.url_type ?? '').toLowerCase();
      const sa = ta === 'launch' || ta === 'web' || ta === 'browser' ? 0 : 1;
      const sb = tb === 'launch' || tb === 'web' || tb === 'browser' ? 0 : 1;
      return sa - sb;
    });
    for (const item of ordered) {
      out.push(...collectUrls(item));
    }
  } else {
    const rec = asRecord(obj);
    if (rec) {
      for (const key of ['url', 'link', 'action_url', 'href', 'web_url']) {
        const val = rec[key];
        if (typeof val === 'string' && (val.startsWith('http://') || val.startsWith('https://') || val.startsWith('/'))) {
          out.push(val.startsWith('/') ? `${MESH_BASE_URL}${val}` : val);
        }
      }
      for (const key of ['urls', 'links', 'items']) {
        if (key in rec) {
          out.push(...collectUrls(rec[key]));
        }
      }
    }
  }
  return Array.from(new Set(out));
}

function flattenMaterialRecords(rawMaterials: unknown[]): Array<Record<string, unknown>> {
  const records: Array<Record<string, unknown>> = [];
  for (const raw of rawMaterials) {
    const mat = asRecord(raw);
    if (!mat) continue;
    const nested = mat.items;
    if (Array.isArray(nested) && nested.length > 0) {
      const parentType = String(mat.type_name ?? mat.type ?? mat.action_name ?? 'material');
      for (const subRaw of nested) {
        const sub = asRecord(subRaw);
        if (!sub) continue;
        const merged: Record<string, unknown> = { ...sub };
        if (!merged.type && !merged.material_type && !merged.type_name) {
          merged.type_name = parentType;
        }
        if (!merged.action_name && mat.action_name) {
          merged.action_name = mat.action_name;
        }
        records.push(merged);
      }
    } else {
      records.push(mat);
    }
  }
  return records;
}

export function parseProfilesPayload(rawJson: unknown): MeshStudentProfile[] {
  const root = asRecord(rawJson);
  if (!root) return [];

  const profileMeta = asRecord(root.profile);
  const topProfileId = String(profileMeta?.id ?? root.id ?? '').trim();
  const role = String(profileMeta?.type ?? root.role ?? 'student').trim() || 'student';

  const candidates: Array<Record<string, unknown>> = [];
  for (const key of ['children', 'students', 'profiles']) {
    const arr = root[key];
    if (Array.isArray(arr)) {
      for (const item of arr) {
        const rec = asRecord(item);
        if (rec) candidates.push(rec);
      }
    }
  }

  if (candidates.length === 0 && (root.id || profileMeta?.id)) {
    candidates.push(profileMeta ?? root);
  }

  const students: MeshStudentProfile[] = [];
  const seenIds = new Set<string>();
  for (const item of candidates) {
    const sid = String(item.id ?? item.student_id ?? '').trim();
    const pid = String(item.contingent_guid ?? item.person_id ?? '').trim();
    const effectiveId = sid || pid;
    if (!effectiveId || seenIds.has(effectiveId)) continue;
    seenIds.add(effectiveId);

    const schoolRec = asRecord(item.school);
    const classRec = asRecord(item.class_unit);
    students.push({
      studentId: effectiveId,
      personId: pid,
      profileId: topProfileId || effectiveId,
      role,
      accountName: buildPersonName(item) || buildPersonName(profileMeta) || `Ученик #${effectiveId}`,
      className: String(item.class_name ?? classRec?.name ?? '').trim(),
      schoolName: String(schoolRec?.short_name ?? schoolRec?.name ?? item.school_name ?? '').trim(),
    });
  }

  return students;
}

export function parseSchedulePayload(rawJson: unknown, targetDate: string): MeshScheduleItem[] {
  let activities: Array<Record<string, unknown>> = [];
  if (Array.isArray(rawJson)) {
    activities = rawJson.map(asRecord).filter((x): x is Record<string, unknown> => x !== null);
  } else {
    const root = asRecord(rawJson);
    if (root) {
      for (const key of ['activities', 'response', 'items', 'payload', 'lessons']) {
        const arr = root[key];
        if (Array.isArray(arr)) {
          activities = arr.map(asRecord).filter((x): x is Record<string, unknown> => x !== null);
          break;
        }
      }
    }
  }

  const lessons: MeshScheduleItem[] = [];
  let fallbackNumber = 0;

  for (const act of activities) {
    const actType = String(act.type ?? act.lesson_type ?? 'LESSON').toUpperCase();
    if (actType === 'BREAK') continue;

    const lessonObj = asRecord(act.lesson) ?? {};
    const subjectObj = asRecord(act.subject);
    const subject = String(
      lessonObj.subject_name ?? act.subject_name ?? subjectObj?.name ?? act.title ?? ''
    ).trim();
    if (!subject) continue;

    fallbackNumber++;
    const lessonNumber = Number(act.number) || fallbackNumber;
    const date = String(act.date ?? act.start_at ?? targetDate).slice(0, 10) || targetDate;
    const startTime = formatHHMM(act.begin_time ?? act.start_at ?? act.begin_utc);
    const endTime = formatHHMM(act.end_time ?? act.finish_at ?? act.end_utc);
    const room = String(act.room_number ?? act.room_name ?? lessonObj.room_number ?? '').trim();
    const teacher = extractTeacher(lessonObj, act);
    const topic = String(lessonObj.theme ?? lessonObj.lesson_theme ?? act.theme ?? '').trim();

    let homeworkSummary = '';
    const rawHw = lessonObj.homework ?? act.homework;
    if (typeof rawHw === 'string') {
      homeworkSummary = rawHw.trim();
    } else {
      const hwRec = asRecord(rawHw);
      if (hwRec) {
        homeworkSummary = String(hwRec.description ?? hwRec.homework ?? '').trim();
      }
    }

    const scheduleItemId = String(
      lessonObj.schedule_item_id ?? act.id ?? lessonObj.id ?? `${date}-${lessonNumber}`
    );

    lessons.push({
      id: stableId('sch', `${date}|${scheduleItemId}|${lessonNumber}|${subject}`),
      date,
      lessonNumber,
      startTime,
      endTime,
      subject,
      room,
      teacher,
      topic,
      homeworkSummary,
      sourceUrl: `${MESH_BASE_URL}/diary/schedules/day`,
    });
  }

  lessons.sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    if (a.startTime !== b.startTime) return (a.startTime || '99:99').localeCompare(b.startTime || '99:99');
    return a.lessonNumber - b.lessonNumber;
  });

  return lessons;
}

export function parseHomeworksPayload(rawJson: unknown, fallbackDate = formatMoscowDate(0)): ParsedHomeworksBundle {
  let entries: Array<Record<string, unknown>> = [];
  if (Array.isArray(rawJson)) {
    entries = rawJson.map(asRecord).filter((x): x is Record<string, unknown> => x !== null);
  } else {
    const root = asRecord(rawJson);
    if (root) {
      for (const key of ['payload', 'items', 'homeworks', 'data', 'results']) {
        const arr = root[key];
        if (Array.isArray(arr)) {
          entries = arr.map(asRecord).filter((x): x is Record<string, unknown> => x !== null);
          break;
        }
      }
    }
  }

  const tasks: MeshTaskItem[] = [];
  const byLessonId = new Map<string, string>();
  const byDateSubject = new Map<string, string>();
  const seenKeys = new Set<string>();

  for (const entry of entries) {
    const subjectObj = asRecord(entry.subject);
    const subject = String(entry.subject_name ?? subjectObj?.name ?? entry.lesson_name ?? '').trim();
    const description = String(
      entry.homework ?? entry.description ?? entry.text ?? entry.homework_entry_text ?? ''
    ).trim();
    if (!subject && !description) continue;

    const rawDate = String(entry.date ?? entry.date_prepared_for ?? entry.homework_date ?? fallbackDate);
    const dueDate = rawDate.slice(0, 10) || fallbackDate;
    const lessonId = String(entry.lesson_id ?? '').trim();
    const hwEntryId = String(entry.homework_entry_id ?? entry.id ?? '').trim();
    const isDone = Boolean(entry.is_done);
    const status: MeshTaskItem['status'] = isDone ? 'completed' : 'pending';

    if (description) {
      if (lessonId && !byLessonId.has(lessonId)) {
        byLessonId.set(lessonId, description);
      }
      const dsKey = `${dueDate}|${subject.toLowerCase()}`;
      if (!byDateSubject.has(dsKey)) {
        byDateSubject.set(dsKey, description);
      }
    }

    const rawMaterials: unknown[] = [];
    for (const arrKey of ['materials', 'additional_materials', 'attachments']) {
      const val = entry[arrKey];
      if (Array.isArray(val)) rawMaterials.push(...val);
    }

    let addedCdzForEntry = false;
    for (const mat of flattenMaterialRecords(rawMaterials)) {
      const title = String(mat.title ?? mat.name ?? mat.type_name ?? 'ЦДЗ').trim();
      const materialType = String(
        mat.content_type ?? mat.type ?? mat.material_type ?? mat.type_name ?? mat.action_name ?? 'material'
      ).trim();
      const selectedMode = String(mat.selected_mode ?? '').trim();
      const actionName = String(mat.action_name ?? '').trim();
      const materialUuid = String(mat.uuid ?? '').trim();
      const urls = collectUrls(mat);
      const safeBrowserUrls = urls.filter((u) => !isBlockedRawApiUrl(u));
      const firstUrl = safeBrowserUrls[0] ?? '';

      const cdz = isCdzMaterial({
        url: firstUrl || urls[0] || '',
        title,
        materialType,
        selectedMode,
        actionName,
      });

      if (!cdz) continue;
      if (!firstUrl && !(materialUuid && hwEntryId)) continue;

      const key = `${dueDate}|${subject}|${materialUuid || firstUrl || title}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);

      tasks.push({
        id: stableId('tsk', key),
        subject: subject || 'Предмет',
        title: title || `ЦДЗ: ${subject}`,
        description,
        dueDate,
        isCdz: true,
        status,
        sourceUrl: firstUrl || `${MESH_BASE_URL}/diary/homeworks`,
        homeworkEntryId: hwEntryId || undefined,
        materialUuid: materialUuid || undefined,
        selectedMode: selectedMode || undefined,
      });
      addedCdzForEntry = true;
    }

    // Add text homework card even when there are no interactive CDZ attachments
    if (!addedCdzForEntry && description) {
      const inlineUrls = description.match(/https?:\/\/[^\s<>"']+/g) ?? [];
      const inlineCdzUrl = inlineUrls.find((u) => isCdzMaterial({ url: u }));
      const key = `${dueDate}|${subject}|${description.slice(0, 80)}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        tasks.push({
          id: stableId('tsk', key),
          subject: subject || 'Предмет',
          title: description.length > 120 ? `${description.slice(0, 117)}...` : description,
          description,
          dueDate,
          isCdz: Boolean(inlineCdzUrl),
          status,
          sourceUrl: inlineCdzUrl ?? `${MESH_BASE_URL}/diary/homeworks`,
          homeworkEntryId: hwEntryId || undefined,
        });
      }
    }
  }

  tasks.sort((a, b) => {
    if (a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
    if (a.isCdz !== b.isCdz) return a.isCdz ? -1 : 1;
    return a.subject.localeCompare(b.subject, 'ru');
  });

  return { tasks, byLessonId, byDateSubject };
}

export function attachHomeworksToSchedule(
  schedule: MeshScheduleItem[],
  bundle: ParsedHomeworksBundle
): MeshScheduleItem[] {
  return schedule.map((lesson) => {
    if (lesson.homeworkSummary) return lesson;
    const matched = bundle.byDateSubject.get(`${lesson.date}|${lesson.subject.toLowerCase()}`);
    if (!matched) return lesson;
    return {
      ...lesson,
      homeworkSummary: matched,
    };
  });
}

export function parseGradesPayload(rawJson: unknown): MeshGradeItem[] {
  const root = asRecord(rawJson);
  const rawList = Array.isArray(rawJson)
    ? rawJson
    : Array.isArray(root?.payload)
      ? root.payload
      : Array.isArray(root?.items)
        ? root.items
        : [];

  const grades: MeshGradeItem[] = [];
  const seen = new Set<string>();

  for (const itemRaw of rawList) {
    const item = asRecord(itemRaw);
    if (!item) continue;

    // Shape A: /subject_marks/short -> { subject_name, periods: [{ marks: [...] }] }
    if (Array.isArray(item.periods)) {
      const subj = String(item.subject_name ?? item.name ?? '').trim();
      for (const pRaw of item.periods) {
        const pRec = asRecord(pRaw);
        const marksArr = Array.isArray(pRec?.marks) ? pRec.marks : [];
        for (const mRaw of marksArr) {
          const m = asRecord(mRaw);
          if (!m) continue;
          const val = String(m.value ?? m.grade ?? '').trim();
          if (!subj || !val) continue;
          const date = String(m.point_date ?? m.date ?? m.created_at ?? formatMoscowDate(0)).slice(0, 10);
          const idSeed = `${m.id ?? ''}|${date}|${subj}|${val}|${m.comment ?? ''}`;
          if (seen.has(idSeed)) continue;
          seen.add(idSeed);
          grades.push({
            id: stableId('grd', idSeed),
            date,
            subject: subj,
            value: val,
            weight: Number(m.weight) || 1,
            comment: String(m.comment ?? '').trim(),
            workType: String(m.control_form_name ?? 'Оценка').trim(),
            sourceUrl: `${MESH_BASE_URL}/diary/marks`,
          });
        }
      }
      continue;
    }

    // Shape B: /marks -> flat mark items
    const subjectObj = asRecord(item.subject);
    const subj = String(item.subject_name ?? subjectObj?.name ?? '').trim();
    let val = String(item.value ?? item.grade ?? '').trim();
    if (!val && Array.isArray(item.values) && item.values.length > 0) {
      const firstVal = asRecord(item.values[0]);
      val = String(firstVal?.name ?? firstVal?.original ?? '').trim();
    }
    if (!subj || !val) continue;

    const date = String(item.date ?? item.point_date ?? item.created_at ?? formatMoscowDate(0)).slice(0, 10);
    const comment = String(item.comment ?? '').trim();
    const workType = String(item.control_form_name ?? item.grade_system_type ?? 'Урок').trim();
    const weight = Number(item.weight) || 1;
    const idSeed = `${item.id ?? ''}|${date}|${subj}|${val}|${comment}`;
    if (seen.has(idSeed)) continue;
    seen.add(idSeed);

    grades.push({
      id: stableId('grd', idSeed),
      date,
      subject: subj,
      value: val,
      weight,
      comment,
      workType,
      sourceUrl: `${MESH_BASE_URL}/diary/marks`,
    });
  }

  grades.sort((a, b) => b.date.localeCompare(a.date));
  return grades;
}

export function extractLaunchUrlFromResponse(
  status: number,
  locationHeader: string | null,
  bodyText: string
): string {
  const normalizeFound = (candidate: string): string => {
    const trimmed = candidate.trim();
    if (!trimmed) return '';
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    if (trimmed.startsWith('/')) return `${MESH_BASE_URL}${trimmed}`;
    return '';
  };

  if (status >= 300 && status < 400 && locationHeader) {
    const loc = normalizeFound(locationHeader);
    if (loc && !isBlockedRawApiUrl(loc)) {
      return loc;
    }
  }
  if (status < 200 || status >= 400) {
    return '';
  }

  const raw = (bodyText ?? '').trim();
  if (!raw) return '';

  const launchKeys = [
    'url',
    'launch_url',
    'redirect_url',
    'link',
    'challenge_running_url',
    'lrsLaunch',
    'lrs_launch',
  ];

  try {
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed === 'string') {
      const val = normalizeFound(parsed);
      return val && !isBlockedRawApiUrl(val) ? val : '';
    }
    const obj = asRecord(parsed);
    if (obj) {
      for (const k of launchKeys) {
        const v = obj[k];
        if (typeof v === 'string') {
          const val = normalizeFound(v);
          if (val && !isBlockedRawApiUrl(val)) return val;
        }
      }
      const nested = obj.data;
      if (typeof nested === 'string') {
        const val = normalizeFound(nested);
        if (val && !isBlockedRawApiUrl(val)) return val;
      }
      const nestedObj = asRecord(nested);
      if (nestedObj) {
        for (const k of launchKeys) {
          const v = nestedObj[k];
          if (typeof v === 'string') {
            const val = normalizeFound(v);
            if (val && !isBlockedRawApiUrl(val)) return val;
          }
        }
      }
    }
  } catch {
    // plain text URL below
  }

  const cleaned = normalizeFound(raw.replace(/^["']|["']$/g, ''));
  if (cleaned && !/\s/.test(cleaned) && !isBlockedRawApiUrl(cleaned)) {
    return cleaned;
  }
  return '';
}

function pickUrlFromEntries(entries: unknown): string {
  if (typeof entries === 'string') {
    const s = entries.trim();
    return /^https?:\/\//i.test(s) ? s : '';
  }
  if (!Array.isArray(entries)) return '';
  const candidates: Array<{ type: string; url: string }> = [];
  for (const item of entries) {
    if (typeof item === 'string' && /^https?:\/\//i.test(item.trim())) {
      if (!isBlockedRawApiUrl(item.trim())) {
        candidates.push({ type: '', url: item.trim() });
      }
    } else {
      const rec = asRecord(item);
      const u = String(rec?.url ?? rec?.link ?? rec?.href ?? '').trim();
      if (/^https?:\/\//i.test(u) && !isBlockedRawApiUrl(u)) {
        candidates.push({
          type: String(rec?.type ?? rec?.url_type ?? '').trim().toLowerCase(),
          url: u,
        });
      }
    }
  }
  for (const pref of ['launch', 'view']) {
    const hit = candidates.find((c) => c.type === pref);
    if (hit) return hit.url;
  }
  return candidates[0]?.url ?? '';
}

export function extractUrlFromAdditionalMaterials(rawJson: unknown, targetUuid = ''): string {
  const root = asRecord(rawJson);
  if (!root || !Array.isArray(root.additional_materials)) return '';

  const mats: Array<Record<string, unknown>> = [];
  for (const entryRaw of root.additional_materials) {
    const entry = asRecord(entryRaw);
    if (!entry) continue;
    if (Array.isArray(entry.material_groups)) {
      for (const grpRaw of entry.material_groups) {
        const grp = asRecord(grpRaw);
        if (grp && Array.isArray(grp.materials)) {
          for (const mRaw of grp.materials) {
            const m = asRecord(mRaw);
            if (m) mats.push(m);
          }
        }
      }
    }
    if (Array.isArray(entry.materials)) {
      for (const mRaw of entry.materials) {
        const m = asRecord(mRaw);
        if (m) mats.push(m);
      }
    }
    if (entry.uuid || entry.urls) mats.push(entry);
  }

  const cleanTarget = targetUuid.trim().toLowerCase();
  if (cleanTarget) {
    for (const m of mats) {
      const uid = String(m.uuid ?? m.id ?? '').trim().toLowerCase();
      if (uid === cleanTarget) {
        const u = pickUrlFromEntries(m.urls) || pickUrlFromEntries(m.url ?? m.link);
        if (u) return u;
      }
    }
  }
  for (const m of mats) {
    const u = pickUrlFromEntries(m.urls) || pickUrlFromEntries(m.url ?? m.link);
    if (u) return u;
  }
  return '';
}

export interface MeshCookieAuth {
  token: string;
  roleCookie: string;
  roleId: string;
  profileId: string;
  studentId: string;
}

export interface MeshHeaderAuthState {
  token: string;
  roleId: string;
  profileId: string;
  profileType: string;
}

const MESH_HEADER_HOSTS = new Set(['uchebnik.mos.ru', 'school.mos.ru', 'dnevnik.mos.ru']);
const MESH_HEADER_PATH_RE = /^\/(cms|api|lrs-dhw|ej)(\/|$)/i;

export function applyMeshAuthHeaders(
  url: string,
  method: string,
  headers: Record<string, string>,
  auth: MeshHeaderAuthState
): Record<string, string> {
  if (!auth.token || method.toUpperCase() === 'OPTIONS') {
    return headers;
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return headers;
  }
  if (parsed.protocol !== 'https:') return headers;
  if (!MESH_HEADER_HOSTS.has(parsed.hostname.toLowerCase())) return headers;
  if (!MESH_HEADER_PATH_RE.test(parsed.pathname)) return headers;

  const next: Record<string, string> = { ...headers };
  const hasHeader = (name: string): boolean => {
    const target = name.toLowerCase();
    return Object.keys(next).some((k) => k.toLowerCase() === target);
  };
  const setIfMissing = (name: string, value: string): void => {
    if (value && !hasHeader(name)) {
      next[name] = value;
    }
  };

  setIfMissing('Authorization', `Bearer ${auth.token}`);
  setIfMissing('Auth-Token', auth.token);
  if (auth.roleId) {
    setIfMissing('X-Mes-RoleId', auth.roleId);
  }
  if (!parsed.pathname.toLowerCase().includes('/additional_materials')) {
    if (auth.profileId) setIfMissing('Profile-Id', auth.profileId);
    if (auth.profileType) setIfMissing('Profile-Type', auth.profileType);
  }
  return next;
}

export async function readMeshSessionAuth(ses: Session): Promise<MeshCookieAuth> {
  const cookies = await ses.cookies.get({});
  const mosCookies = cookies.filter((c) => {
    const dom = (c.domain ?? '').replace(/^\./, '').toLowerCase();
    return dom === 'mos.ru' || dom.endsWith('.mos.ru');
  });

  const pickMosCookie = (name: string): string => {
    const matches = mosCookies.filter((c) => c.name === name && c.value?.trim());
    if (matches.length === 0) return '';
    matches.sort((a, b) => {
      const da = (a.domain ?? '').replace(/^\./, '').toLowerCase();
      const db = (b.domain ?? '').replace(/^\./, '').toLowerCase();
      const score = (d: string) => (d === 'school.mos.ru' ? 0 : d === 'mos.ru' ? 1 : 2);
      return score(da) - score(db);
    });
    return matches[0].value.trim();
  };

  const aupdToken = pickMosCookie('aupd_token');
  const authToken = pickMosCookie('auth_token');
  const roleCookie = pickMosCookie('aupd_current_role') || '2:1';
  const roleId = roleCookie.includes(':') ? roleCookie.split(':')[1]?.trim() || '1' : '1';

  return {
    token: aupdToken || authToken,
    roleCookie,
    roleId,
    profileId: pickMosCookie('profile_id'),
    studentId: pickMosCookie('student_id'),
  };
}

function buildMeshHeaders(
  auth: MeshCookieAuth,
  opts?: {
    subsystem?: string;
    profileId?: string;
    profileType?: string;
    includeProfileHeaders?: boolean;
    globalRoleId?: string;
    referer?: string;
  }
): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json, text/plain, */*',
    'X-Mes-Subsystem': opts?.subsystem ?? 'familyweb',
    'User-Agent': MOS_USER_AGENT,
    Referer: opts?.referer ?? `${MESH_BASE_URL}/diary/schedules/day`,
  };
  if (auth.token) {
    headers.Authorization = `Bearer ${auth.token}`;
    headers['Auth-Token'] = auth.token;
  }
  if (opts?.globalRoleId) {
    headers['X-mes-globalroleid'] = opts.globalRoleId;
  } else if (opts?.includeProfileHeaders) {
    if (opts.profileId) headers['Profile-Id'] = opts.profileId;
    if (opts.profileType) headers['Profile-Type'] = opts.profileType;
    headers['X-Mes-RoleId'] = auth.roleId;
  }
  return headers;
}

async function fetchJsonWithSession(
  ses: Session,
  url: string,
  headers: Record<string, string>
): Promise<{ status: number; data: unknown }> {
  const res = await ses.fetch(url, {
    method: 'GET',
    headers,
    credentials: 'include',
  });
  if (res.status >= 400) {
    return { status: res.status, data: null };
  }
  try {
    return { status: res.status, data: await res.json() };
  } catch {
    return { status: res.status, data: null };
  }
}

export async function fetchFullMeshSnapshot(
  ses: Session,
  previous: MeshSnapshot
): Promise<{ snapshot: MeshSnapshot | null; authError: boolean; errorMessage?: string }> {
  const auth = await readMeshSessionAuth(ses);
  if (!auth.token) {
    return { snapshot: null, authError: true };
  }

  let profile: MeshStudentProfile | null = null;
  let sawAuthError = false;

  for (const [path, subsystem] of [
    ['/api/family/web/v1/profile', 'familyweb'],
    ['/api/family/mobile/v1/profile', 'familymp'],
  ] as const) {
    const res = await fetchJsonWithSession(
      ses,
      `${MESH_BASE_URL}${path}`,
      buildMeshHeaders(auth, { subsystem })
    );
    if (res.status === 401 || res.status === 403) {
      sawAuthError = true;
      continue;
    }
    if (res.data) {
      const profiles = parseProfilesPayload(res.data);
      if (profiles.length > 0) {
        profile =
          profiles.find((p) => p.studentId === previous.studentId) ??
          profiles[0];
        break;
      }
    }
  }

  if (!profile) {
    return { snapshot: null, authError: sawAuthError };
  }

  const dates = Array.from({ length: 7 }, (_, i) => formatMoscowDate(i));
  const dateFrom = formatMoscowDate(-1);
  const dateTo = formatMoscowDate(7);
  const marksFrom = formatMoscowDate(-45);
  const today = dates[0];

  const schedulePromises = dates.map(async (d) => {
    for (const [path, subsystem] of [
      [`/api/family/web/v1/schedule?student_id=${encodeURIComponent(profile!.studentId)}&date=${d}`, 'familyweb'],
      [`/api/family/mobile/v1/schedule?student_id=${encodeURIComponent(profile!.studentId)}&date=${d}`, 'familymp'],
    ] as const) {
      const res = await fetchJsonWithSession(
        ses,
        `${MESH_BASE_URL}${path}`,
        buildMeshHeaders(auth, { subsystem })
      );
      if (res.data) {
        return parseSchedulePayload(res.data, d);
      }
    }
    if (profile!.personId) {
      const url = `${MESH_BASE_URL}/api/eventcalendar/v1/api/events?person_ids=${encodeURIComponent(profile!.personId)}&begin_date=${d}&end_date=${d}&expand=homework,marks`;
      const res = await fetchJsonWithSession(ses, url, buildMeshHeaders(auth, { subsystem: 'familyweb' }));
      if (res.data) {
        return parseSchedulePayload(res.data, d);
      }
    }
    return [] as MeshScheduleItem[];
  });

  const homeworksPromise = (async (): Promise<ParsedHomeworksBundle> => {
    for (const [url, subsystem] of [
      [
        `${MESH_BASE_URL}/api/family/web/v1/homeworks?from=${dateFrom}&to=${dateTo}&student_id=${encodeURIComponent(profile!.studentId)}`,
        'familyweb',
      ],
      [
        `${MESH_BASE_URL}/api/family/mobile/v1/homeworks?begin_date=${dateFrom}&end_date=${dateTo}&student_id=${encodeURIComponent(profile!.studentId)}`,
        'familymp',
      ],
    ] as const) {
      const res = await fetchJsonWithSession(ses, url, buildMeshHeaders(auth, { subsystem }));
      if (res.data) {
        return parseHomeworksPayload(res.data, dates[1] ?? today);
      }
    }
    return { tasks: [], byLessonId: new Map(), byDateSubject: new Map() };
  })();

  const gradesPromise = (async (): Promise<MeshGradeItem[]> => {
    const combined: MeshGradeItem[] = [];
    for (const [url, subsystem] of [
      [
        `${MESH_BASE_URL}/api/family/web/v1/marks?student_id=${encodeURIComponent(profile!.studentId)}&from=${marksFrom}&to=${today}`,
        'familyweb',
      ],
      [
        `${MESH_BASE_URL}/api/family/web/v1/subject_marks/short?student_id=${encodeURIComponent(profile!.studentId)}`,
        'familyweb',
      ],
      [
        `${MESH_BASE_URL}/api/family/mobile/v1/subject_marks/short?student_id=${encodeURIComponent(profile!.studentId)}`,
        'familymp',
      ],
    ] as const) {
      const res = await fetchJsonWithSession(ses, url, buildMeshHeaders(auth, { subsystem }));
      if (res.data) {
        const parsed = parseGradesPayload(res.data);
        if (parsed.length > 0) {
          return parsed;
        }
      }
    }
    return combined;
  })();

  const [schedulePerDay, homeworksBundle, grades] = await Promise.all([
    Promise.all(schedulePromises),
    homeworksPromise,
    gradesPromise,
  ]);

  const rawSchedule = schedulePerDay.flat();
  const schedule = attachHomeworksToSchedule(rawSchedule, homeworksBundle);

  return {
    authError: false,
    snapshot: {
      connected: true,
      accountName: profile.accountName,
      lastSyncedAt: new Date().toISOString(),
      sourceUrl: `${MESH_BASE_URL}/diary/schedules/day`,
      syncError: null,
      studentId: profile.studentId,
      profileId: profile.profileId,
      profileRole: profile.role,
      className: profile.className,
      schoolName: profile.schoolName,
      schedule: schedule.length > 0 ? schedule : previous.schedule,
      grades: grades.length > 0 ? grades : previous.grades,
      tasks: homeworksBundle.tasks.length > 0 ? homeworksBundle.tasks : previous.tasks,
      textbooks: previous.textbooks,
    },
  };
}

export async function resolveMaterialLaunchUrl(
  ses: Session,
  params: {
    homeworkEntryId: string;
    materialUuid: string;
    selectedMode?: string;
    profileId?: string;
    profileType?: string;
    studentId?: string;
  }
): Promise<{ ok: boolean; url?: string; error?: string }> {
  const hwEid = params.homeworkEntryId.trim();
  const matUuid = params.materialUuid.trim();
  if (!hwEid || !matUuid) {
    return { ok: false, error: 'Недостаточно данных (homework_entry_id / material_id) для запуска ЦДЗ.' };
  }

  const auth = await readMeshSessionAuth(ses);
  if (!auth.token) {
    return { ok: false, error: 'Сессия МЭШ не найдена. Войдите в school.mos.ru во встроенном браузере.' };
  }

  const role = (params.profileType || 'student').trim() || 'student';
  const profileIds = Array.from(
    new Set([params.profileId, params.studentId].map((x) => String(x ?? '').trim()).filter(Boolean))
  );
  if (profileIds.length === 0) profileIds.push('');

  const qs = new URLSearchParams({
    homework_entry_id: hwEid,
    material_id: matUuid,
  }).toString();

  const statusCodes: number[] = [];

  // Tier 1: LRS launch (supports HTTP 302 Location OR 302/200 text body)
  for (const pid of profileIds) {
    for (const subsystem of ['familyweb', 'familymp'] as const) {
      const res = await ses.fetch(`${MESH_BASE_URL}/api/ej/partners/v1/homeworks/launch?${qs}`, {
        method: 'GET',
        headers: buildMeshHeaders(auth, {
          subsystem,
          profileId: pid,
          profileType: role,
          includeProfileHeaders: true,
          referer: `${MESH_BASE_URL}/diary/homeworks`,
        }),
        redirect: 'manual',
        credentials: 'include',
      });
      statusCodes.push(res.status);
      const bodyText = await res.text().catch(() => '');
      const found = extractLaunchUrlFromResponse(res.status, res.headers.get('location'), bodyText);
      if (found) {
        return { ok: true, url: found };
      }
    }
  }

  // Tier 2: additional_materials
  const modes = Array.from(
    new Set([params.selectedMode?.trim().toLowerCase(), 'execute', 'learn'].filter((x): x is string => Boolean(x)))
  );
  for (const mode of modes) {
    const res = await ses.fetch(`${MESH_BASE_URL}/api/family/materials/v1/additional_materials`, {
      method: 'POST',
      headers: {
        ...buildMeshHeaders(auth, {
          subsystem: 'familyweb',
          includeProfileHeaders: false,
          globalRoleId: auth.roleId,
          referer: `${MESH_BASE_URL}/diary/homeworks`,
        }),
        'Content-Type': 'application/json;charset=UTF-8',
      },
      body: JSON.stringify({
        materials: [{ uuid: matUuid, selected_mode: mode, purpose: 'for_home' }],
      }),
      credentials: 'include',
    });
    statusCodes.push(res.status);
    if (res.ok) {
      try {
        const json = await res.json();
        const found = extractUrlFromAdditionalMaterials(json, matUuid);
        if (found) return { ok: true, url: found };
      } catch {
        // continue
      }
    }
  }

  // Tier 3: legacy endpoint
  const legacyRes = await ses.fetch(`https://dnevnik.mos.ru/ej/family/homework/launch?${qs}`, {
    method: 'GET',
    headers: buildMeshHeaders(auth, {
      subsystem: 'familymp',
      profileId: profileIds[0],
      profileType: role,
      includeProfileHeaders: true,
      referer: `${MESH_BASE_URL}/diary/homeworks`,
    }),
    redirect: 'manual',
    credentials: 'include',
  });
  statusCodes.push(legacyRes.status);
  const legacyBody = await legacyRes.text().catch(() => '');
  const legacyFound = extractLaunchUrlFromResponse(legacyRes.status, legacyRes.headers.get('location'), legacyBody);
  if (legacyFound) {
    return { ok: true, url: legacyFound };
  }

  if (statusCodes.length > 0 && statusCodes.every((s) => s === 401 || s === 403)) {
    return { ok: false, error: 'Сессия МЭШ истекла (401/403). Обновите страницу school.mos.ru в браузере.' };
  }

  return {
    ok: false,
    error: `МЭШ не вернул ссылку запуска ЦДЗ (${statusCodes.slice(0, 4).join(', ')}). Откройте задание прямо из school.mos.ru.`,
  };
}
