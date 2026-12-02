import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Calendar,
  CheckSquare,
  ExternalLink,
  Globe,
  GraduationCap,
  RefreshCw,
  Sparkles,
  Zap,
} from 'lucide-react';
import type {
  AgentMode,
  MeshScheduleItem,
  MeshSnapshot,
  MeshTaskItem,
  NavSection,
} from '../../../shared/types';

interface MeshViewsProps {
  section: Extract<NavSection, 'diary' | 'schedule' | 'grades' | 'tasks' | 'textbooks'>;
  mode: AgentMode;
  mesh: MeshSnapshot;
  syncing: boolean;
  onSyncNow: () => void;
  onOpenBrowserUrl: (url: string) => void;
  onLaunchTask: (task: MeshTaskItem) => void;
  onSolveTask: (task: MeshTaskItem) => void;
  onAutoSolveLesson: (lesson: MeshScheduleItem, matchedTask?: MeshTaskItem) => void;
  onAutoSolveDayCdz: (items: Array<{ lesson: MeshScheduleItem; matchedTask?: MeshTaskItem }>) => void;
  onAskAgent: (command: string) => void;
}

function findMatchingCdzForLesson(lesson: MeshScheduleItem, tasks: MeshTaskItem[]): MeshTaskItem | undefined {
  const subj = lesson.subject.toLowerCase().trim();
  const sameDateCdz = tasks.find(
    (t) => t.dueDate === lesson.date && t.subject.toLowerCase().trim() === subj && t.isCdz
  );
  if (sameDateCdz) return sameDateCdz;
  const sameDateAny = tasks.find((t) => t.dueDate === lesson.date && t.subject.toLowerCase().trim() === subj);
  if (sameDateAny?.isCdz) return sameDateAny;
  return tasks.find((t) => t.isCdz && t.subject.toLowerCase().trim() === subj && t.status !== 'completed');
}

function lessonHasCdz(lesson: MeshScheduleItem, matchedTask?: MeshTaskItem): boolean {
  if (matchedTask?.isCdz) return true;
  return /(?:цдз|цу\s*дз|цифров\w*\s+домашн|онлайн-?тест|тренаж[её]р)/iu.test(lesson.homeworkSummary || '');
}

function moscowDateIso(offsetDays = 0): string {
  const shifted = new Date(Date.now() + offsetDays * 86_400_000);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Moscow',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(shifted);
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${d}`;
}

function formatRuDate(iso: string): string {
  try {
    const dt = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
    return dt.toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'long' });
  } catch {
    return iso;
  }
}

export const MeshViews: React.FC<MeshViewsProps> = ({
  section,
  mode,
  mesh,
  syncing,
  onSyncNow,
  onOpenBrowserUrl,
  onLaunchTask,
  onSolveTask,
  onAutoSolveLesson,
  onAutoSolveDayCdz,
  onAskAgent,
}) => {
  const todayIso = moscowDateIso(0);
  const tomorrowIso = moscowDateIso(1);

  const [dayMode, setDayMode] = useState<'today' | 'tomorrow' | 'week'>('tomorrow');
  const [taskFilter, setTaskFilter] = useState<'all' | 'cdz' | 'pending'>('all');

  const syncedLabel = mesh.lastSyncedAt
    ? `Обновлено: ${new Date(mesh.lastSyncedAt).toLocaleString('ru-RU')}`
    : 'Ещё не синхронизировано';

  const accountSubtitleParts = [mesh.accountName, mesh.className, mesh.schoolName].filter(Boolean);

  const filteredSchedule = useMemo(() => {
    if (dayMode === 'today') {
      return mesh.schedule.filter((s) => s.date === todayIso);
    }
    if (dayMode === 'tomorrow') {
      const tom = mesh.schedule.filter((s) => s.date === tomorrowIso);
      if (tom.length > 0 || mesh.schedule.length === 0) return tom;
      // Fallback to first upcoming date if tomorrow is weekend/holiday
      const nextDate = mesh.schedule.find((s) => s.date >= todayIso)?.date;
      return nextDate ? mesh.schedule.filter((s) => s.date === nextDate) : [];
    }
    return mesh.schedule;
  }, [mesh.schedule, dayMode, todayIso, tomorrowIso]);

  const filteredTasks = useMemo(() => {
    return mesh.tasks.filter((t) => {
      if (taskFilter === 'cdz') return t.isCdz;
      if (taskFilter === 'pending') return t.status !== 'completed';
      return true;
    });
  }, [mesh.tasks, taskFilter]);

  const scheduleCdzEntries = useMemo(() => {
    const out: Array<{ lesson: MeshScheduleItem; matchedTask?: MeshTaskItem }> = [];
    for (const lesson of filteredSchedule) {
      const matchedTask = findMatchingCdzForLesson(lesson, mesh.tasks);
      if (lessonHasCdz(lesson, matchedTask)) {
        out.push({ lesson, matchedTask });
      }
    }
    return out;
  }, [filteredSchedule, mesh.tasks]);

  const subjectAverages = useMemo(() => {
    const map = new Map<string, { sum: number; weight: number; count: number }>();
    for (const g of mesh.grades) {
      const num = Number(String(g.value).replace(',', '.').replace(/[^\d.]/g, ''));
      if (!Number.isFinite(num) || num < 1 || num > 5) continue;
      const w = g.weight > 0 ? g.weight : 1;
      const cur = map.get(g.subject) ?? { sum: 0, weight: 0, count: 0 };
      cur.sum += num * w;
      cur.weight += w;
      cur.count += 1;
      map.set(g.subject, cur);
    }
    return Array.from(map.entries())
      .map(([subject, stat]) => ({
        subject,
        avg: stat.weight > 0 ? (stat.sum / stat.weight).toFixed(2) : '—',
        count: stat.count,
      }))
      .sort((a, b) => a.subject.localeCompare(b.subject, 'ru'));
  }, [mesh.grades]);

  return (
    <div className="workspace-scroll" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Header strip */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>
            {section === 'diary' && 'Электронный дневник МЭШ'}
            {section === 'schedule' && 'Расписание уроков'}
            {section === 'grades' && 'Оценки и успеваемость'}
            {section === 'tasks' && 'Домашние задания и ЦДЗ'}
            {section === 'textbooks' && 'Учебники и библиотека МЭШ'}
          </h1>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 3 }}>
            {mesh.connected
              ? `${accountSubtitleParts.join(' · ') || 'МЭШ подключён'} · ${syncedLabel}`
              : 'Локальный режим — войдите в МЭШ во встроенном браузере'}
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            className="btn"
            onClick={() =>
              onOpenBrowserUrl(section === 'textbooks' ? 'https://uchebnik.mos.ru' : 'https://school.mos.ru/diary/schedules/day')
            }
          >
            <Globe size={14} />
            <span>{mesh.connected ? 'Открыть в браузере' : 'Войти в МЭШ'}</span>
          </button>
          <button type="button" className="btn btn-primary" disabled={syncing} onClick={onSyncNow}>
            <RefreshCw size={14} className={syncing ? 'spin' : ''} />
            <span>{syncing ? 'Загружаю...' : 'Обновить из МЭШ'}</span>
          </button>
        </div>
      </div>

      {/* Unauthenticated / Sync warning */}
      {(!mesh.connected || mesh.syncError) && (
        <div
          className="card"
          style={{
            borderColor: 'rgba(245, 158, 11, 0.35)',
            background: 'rgba(245, 158, 11, 0.06)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 14,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, maxWidth: 680 }}>
            <AlertCircle size={18} color="#f59e0b" style={{ marginTop: 2, flexShrink: 0 }} />
            <div>
              <div style={{ fontWeight: 600, color: '#fcd34d' }}>
                {mesh.connected ? 'Нужна повторная синхронизация МЭШ' : 'Вход в аккаунт МЭШ выполняется вручную'}
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 3 }}>
                {mesh.syncError ||
                  'Откройте встроенный браузер и войдите в school.mos.ru. После входа расписание, оценки и ЦДЗ подтянутся автоматически через API МЭШ.'}
              </div>
            </div>
          </div>
          <button type="button" className="btn btn-amber" onClick={() => onOpenBrowserUrl('https://school.mos.ru')}>
            Открыть вход МЭШ
          </button>
        </div>
      )}

      {/* DIARY OVERVIEW */}
      {section === 'diary' && (
        <>
          <div className="grid-3">
            <div className="card">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--text-secondary)', fontSize: 12 }}>
                <Calendar size={15} color="#3b82f6" />
                <span>Уроков загружено</span>
              </div>
              <div style={{ fontSize: 28, fontWeight: 700, marginTop: 8 }}>{mesh.schedule.length}</div>
            </div>
            <div className="card">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--text-secondary)', fontSize: 12 }}>
                <CheckSquare size={15} color="#f59e0b" />
                <span>Заданий и ЦДЗ</span>
              </div>
              <div style={{ fontSize: 28, fontWeight: 700, marginTop: 8 }}>{mesh.tasks.length}</div>
            </div>
            <div className="card">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--text-secondary)', fontSize: 12 }}>
                <GraduationCap size={15} color="#10b981" />
                <span>Загружено оценок</span>
              </div>
              <div style={{ fontSize: 28, fontWeight: 700, marginTop: 8 }}>{mesh.grades.length}</div>
            </div>
          </div>

          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontWeight: 600 }}>Быстрые команды для ИИ</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <button
                type="button"
                className="btn"
                onClick={() => onAskAgent('Проверь, какие у меня уроки и задания на завтра, и помоги с решением')}
              >
                <Sparkles size={13} color="#60a5fa" />
                <span>План на завтра</span>
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => onAskAgent('Найди мои невыполненные домашние задания и разбери, как их сделать')}
              >
                <Sparkles size={13} color="#60a5fa" />
                <span>Разобрать ДЗ</span>
              </button>
            </div>
          </div>

          {mesh.tasks.some((t) => t.isCdz && t.status !== 'completed') && (
            <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <div style={{ fontWeight: 600 }}>Актуальные ЦДЗ — запуск и авто-решение в 1 клик</div>
                <span className="badge badge-blue">
                  {mesh.tasks.filter((t) => t.isCdz && t.status !== 'completed').length} ЦДЗ
                </span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {mesh.tasks
                  .filter((t) => t.isCdz && t.status !== 'completed')
                  .slice(0, 6)
                  .map((task) => (
                    <div
                      key={task.id}
                      className="card-elevated"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                        flexWrap: 'wrap',
                      }}
                    >
                      <div style={{ minWidth: 200, flex: 1 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <span style={{ fontWeight: 600 }}>{task.subject}</span>
                          <span className="badge badge-blue">ЦДЗ</span>
                          <span className="badge">{task.dueDate}</span>
                        </div>
                        <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 3 }}>
                          {task.title}
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button type="button" className="btn" onClick={() => onLaunchTask(task)}>
                          <ExternalLink size={13} />
                          <span>Открыть</span>
                        </button>
                        <button type="button" className="btn btn-primary" onClick={() => onSolveTask(task)}>
                          <Sparkles size={13} />
                          <span>Решить</span>
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* SCHEDULE */}
      {(section === 'schedule' || section === 'diary') && (
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <div style={{ fontWeight: 600 }}>Расписание</div>
              <span className="badge">{filteredSchedule.length} уроков</span>
              {mode === 'autonomous' && scheduleCdzEntries.length > 0 && (
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ padding: '4px 10px', fontSize: 12 }}
                  onClick={() => onAutoSolveDayCdz(scheduleCdzEntries)}
                  title="Создать чат, открыть Split View браузера и автоматически решить все ЦДЗ выбранного расписания"
                >
                  <Zap size={13} />
                  <span>Авто решение ЦДЗ ({scheduleCdzEntries.length})</span>
                </button>
              )}
            </div>

            <div style={{ display: 'flex', gap: 4 }}>
              {(
                [
                  ['today', 'Сегодня'],
                  ['tomorrow', 'Завтра'],
                  ['week', 'Все дни'],
                ] as const
              ).map(([modeKey, label]) => (
                <button
                  key={modeKey}
                  type="button"
                  className={`btn ${dayMode === modeKey ? 'btn-primary' : ''}`}
                  style={{ padding: '4px 10px', fontSize: 12 }}
                  onClick={() => setDayMode(modeKey)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {filteredSchedule.length === 0 ? (
            <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>
              {mesh.schedule.length === 0
                ? 'Уроков пока нет. Войдите в school.mos.ru во встроенном браузере и нажмите «Обновить из МЭШ».'
                : 'На выбранный день уроков нет (выходной или каникулы). Переключите на «Завтра» или «Все дни».'}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {filteredSchedule.map((item, idx) => {
                const prevDate = idx > 0 ? filteredSchedule[idx - 1].date : null;
                const showDateHeader = dayMode === 'week' && item.date !== prevDate;
                return (
                  <React.Fragment key={item.id}>
                    {showDateHeader && (
                      <div
                        style={{
                          fontSize: 12,
                          fontWeight: 600,
                          color: '#93c5fd',
                          marginTop: idx === 0 ? 0 : 6,
                          paddingLeft: 2,
                        }}
                      >
                        {formatRuDate(item.date)} ({item.date})
                      </div>
                    )}
                    <div
                      className="card-elevated"
                      style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}
                    >
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                          <span style={{ fontWeight: 600 }}>
                            {item.lessonNumber}. {item.subject}
                          </span>
                          {item.startTime && (
                            <span className="mono" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                              {item.startTime}{item.endTime ? `–${item.endTime}` : ''}
                            </span>
                          )}
                          {item.room && <span className="badge">каб. {item.room}</span>}
                          {item.teacher && (
                            <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{item.teacher}</span>
                          )}
                        </div>
                        {item.topic && (
                          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 3 }}>
                            Тема: {item.topic}
                          </div>
                        )}
                        {item.homeworkSummary && (
                          <div style={{ fontSize: 12, color: '#93c5fd', marginTop: 4 }}>
                            ДЗ: {item.homeworkSummary}
                          </div>
                        )}
                      </div>
                      <div style={{ display: 'flex', gap: 6, flexShrink: 0, flexWrap: 'wrap' }}>
                        {mode === 'autonomous' &&
                          (() => {
                            const matchedTask = findMatchingCdzForLesson(item, mesh.tasks);
                            if (!lessonHasCdz(item, matchedTask)) return null;
                            return (
                              <button
                                type="button"
                                className="btn btn-primary"
                                onClick={() => onAutoSolveLesson(item, matchedTask)}
                                title="Открыть ЦДЗ в новом чате + браузере справа и автоматически решить с ИИ"
                              >
                                <Zap size={13} />
                                <span>Авто решение ЦДЗ</span>
                              </button>
                            );
                          })()}
                        <button
                          type="button"
                          className="btn"
                          onClick={() =>
                            onAskAgent(
                              `Помоги подготовиться к уроку «${item.subject}»${
                                item.homeworkSummary ? ` и разбери домашнее задание: ${item.homeworkSummary}` : '.'
                              }`
                            )
                          }
                        >
                          <Sparkles size={13} />
                          <span>ИИ</span>
                        </button>
                      </div>
                    </div>
                  </React.Fragment>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* GRADES */}
      {section === 'grades' && (
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
            <div style={{ fontWeight: 600 }}>Оценки и средний балл</div>
            <span className="badge">{mesh.grades.length} оценок</span>
          </div>

          {subjectAverages.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {subjectAverages.map((sa) => (
                <span key={sa.subject} className="badge badge-blue" style={{ padding: '4px 9px', fontSize: 11.5 }}>
                  {sa.subject}: <strong style={{ marginLeft: 3 }}>{sa.avg}</strong>
                </span>
              ))}
            </div>
          )}

          {mesh.grades.length === 0 ? (
            <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>
              Оценки пока не загружены. Войдите в МЭШ во встроенном браузере и нажмите «Обновить из МЭШ».
            </div>
          ) : (
            <div className="grid-2">
              {mesh.grades.map((g) => (
                <div
                  key={g.id}
                  className="card-elevated"
                  style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}
                >
                  <div>
                    <div style={{ fontWeight: 600 }}>{g.subject}</div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      {g.date} · {g.workType}
                      {g.weight > 1 ? ` · вес ×${g.weight}` : ''}
                      {g.comment ? ` · ${g.comment}` : ''}
                    </div>
                  </div>
                  <div
                    className={`badge ${
                      g.value.startsWith('5')
                        ? 'badge-green'
                        : g.value.startsWith('4')
                          ? 'badge-blue'
                          : g.value.startsWith('3')
                            ? 'badge-amber'
                            : 'badge-red'
                    }`}
                    style={{ fontSize: 15, padding: '4px 11px' }}
                  >
                    {g.value}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TASKS & CDZ */}
      {(section === 'tasks' || section === 'diary') && (
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <div style={{ fontWeight: 600 }}>Домашние задания и ЦДЗ</div>
              <span className="badge">{filteredTasks.length}</span>
            </div>
            <div style={{ display: 'flex', gap: 4 }}>
              {(
                [
                  ['all', 'Все'],
                  ['cdz', 'Только ЦДЗ'],
                  ['pending', 'Невыполненные'],
                ] as const
              ).map(([fKey, label]) => (
                <button
                  key={fKey}
                  type="button"
                  className={`btn ${taskFilter === fKey ? 'btn-primary' : ''}`}
                  style={{ padding: '4px 10px', fontSize: 12 }}
                  onClick={() => setTaskFilter(fKey)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {filteredTasks.length === 0 ? (
            <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>
              Список заданий по выбранному фильтру пуст. Нажмите «Обновить из МЭШ» после входа в дневник.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {filteredTasks.map((task) => (
                <div
                  key={task.id}
                  className="card-elevated"
                  style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}
                >
                  <div style={{ minWidth: 220, flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span style={{ fontWeight: 600 }}>{task.subject}</span>
                      {task.isCdz && <span className="badge badge-blue">ЦДЗ</span>}
                      <span className={`badge ${task.status === 'completed' ? 'badge-green' : 'badge-amber'}`}>
                        {task.status === 'completed' ? 'Выполнено' : 'К выполнению'}
                      </span>
                      <span className="badge">{task.dueDate}</span>
                    </div>
                    <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 4 }}>{task.title}</div>
                    {task.description && task.description !== task.title && (
                      <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>{task.description}</div>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button type="button" className="btn" onClick={() => onLaunchTask(task)}>
                      <ExternalLink size={13} />
                      <span>Открыть</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => onSolveTask(task)}
                      title={
                        task.isCdz
                          ? 'Открыть ЦДЗ через токен МЭШ и автоматически решить с ИИ'
                          : 'Разобрать и решить задание с ИИ'
                      }
                    >
                      <Sparkles size={13} />
                      <span>{task.isCdz ? 'Решить' : 'Разобрать с ИИ'}</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TEXTBOOKS */}
      {section === 'textbooks' && (
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ fontWeight: 600 }}>Учебники и материалы МЭШ</div>
            <button type="button" className="btn" onClick={() => onOpenBrowserUrl('https://uchebnik.mos.ru')}>
              <BookOpen size={14} />
              <span>Открыть uchebnik.mos.ru</span>
            </button>
          </div>
          {mesh.textbooks.length === 0 ? (
            <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>
              Откройте библиотеку uchebnik.mos.ru во встроенном браузере и нажмите «Обновить из МЭШ», чтобы сохранить быстрые ссылки на учебники.
            </div>
          ) : (
            <div className="grid-2">
              {mesh.textbooks.map((tb) => (
                <div
                  key={tb.id}
                  className="card-elevated"
                  style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}
                >
                  <div>
                    <div style={{ fontWeight: 600 }}>{tb.title}</div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      {tb.subject} {tb.author ? `· ${tb.author}` : ''}
                    </div>
                  </div>
                  <button type="button" className="btn" onClick={() => onOpenBrowserUrl(tb.url)}>
                    Открыть
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
