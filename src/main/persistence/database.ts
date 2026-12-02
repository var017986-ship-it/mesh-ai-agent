import fs from 'node:fs';
import path from 'node:path';
import initSqlJs, { type Database as SqlJsDatabase, type SqlJsStatic } from 'sql.js';
import {
  DEFAULT_SETTINGS,
  type AgentEvent,
  type AppSettings,
  type AutomationRule,
  type ChatMessage,
  type ChatThread,
  type MeshGradeItem,
  type MeshScheduleItem,
  type MeshSnapshot,
  type MeshTaskItem,
  type MeshTextbookItem,
} from '../../shared/types';
import { redactSecrets } from '../../shared/redact';

export interface DatabaseOptions {
  dbPath: string;
  wasmPath?: string;
}

const MIGRATIONS: Array<{ version: number; sql: string }> = [
  {
    version: 1,
    sql: `
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS chats (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        pinned INTEGER NOT NULL DEFAULT 0,
        last_task_summary TEXT,
        created_at TEXT NOT NULL,
        last_activity_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        chat_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        attachments_json TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (chat_id) REFERENCES chats(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_messages_chat_created ON messages(chat_id, created_at);

      CREATE TABLE IF NOT EXISTS automations (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        command TEXT NOT NULL,
        schedule_json TEXT NOT NULL,
        target_site TEXT NOT NULL,
        subject_filter TEXT,
        status TEXT NOT NULL,
        last_run_at TEXT,
        next_run_at TEXT,
        last_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agent_runs (
        id TEXT PRIMARY KEY,
        chat_id TEXT,
        automation_id TEXT,
        goal TEXT NOT NULL,
        status TEXT NOT NULL,
        active_site TEXT,
        waiting_reason TEXT,
        error_message TEXT,
        started_at TEXT NOT NULL,
        finished_at TEXT
      );

      CREATE TABLE IF NOT EXISTS agent_events (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        kind TEXT NOT NULL,
        tool TEXT,
        site TEXT,
        summary TEXT NOT NULL,
        sensitive INTEGER NOT NULL DEFAULT 0
      );

      CREATE INDEX IF NOT EXISTS idx_agent_events_ts ON agent_events(timestamp DESC);

      CREATE TABLE IF NOT EXISTS mesh_meta (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        connected INTEGER NOT NULL DEFAULT 0,
        account_name TEXT,
        last_synced_at TEXT,
        source_url TEXT,
        sync_error TEXT
      );

      CREATE TABLE IF NOT EXISTS mesh_schedule (
        id TEXT PRIMARY KEY,
        date TEXT NOT NULL,
        lesson_number INTEGER NOT NULL,
        start_time TEXT NOT NULL,
        end_time TEXT NOT NULL,
        subject TEXT NOT NULL,
        room TEXT NOT NULL,
        teacher TEXT NOT NULL,
        topic TEXT NOT NULL,
        homework_summary TEXT NOT NULL,
        source_url TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS mesh_grades (
        id TEXT PRIMARY KEY,
        date TEXT NOT NULL,
        subject TEXT NOT NULL,
        value TEXT NOT NULL,
        weight REAL NOT NULL,
        comment TEXT NOT NULL,
        work_type TEXT NOT NULL,
        source_url TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS mesh_tasks (
        id TEXT PRIMARY KEY,
        subject TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        due_date TEXT NOT NULL,
        is_cdz INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL,
        source_url TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS mesh_textbooks (
        id TEXT PRIMARY KEY,
        subject TEXT NOT NULL,
        title TEXT NOT NULL,
        author TEXT NOT NULL,
        url TEXT NOT NULL
      );
    `,
  },
  {
    version: 2,
    sql: `
      ALTER TABLE mesh_meta ADD COLUMN student_id TEXT;
      ALTER TABLE mesh_meta ADD COLUMN profile_id TEXT;
      ALTER TABLE mesh_meta ADD COLUMN profile_role TEXT;
      ALTER TABLE mesh_meta ADD COLUMN class_name TEXT;
      ALTER TABLE mesh_meta ADD COLUMN school_name TEXT;
      ALTER TABLE mesh_tasks ADD COLUMN homework_entry_id TEXT NOT NULL DEFAULT '';
      ALTER TABLE mesh_tasks ADD COLUMN material_uuid TEXT NOT NULL DEFAULT '';
      ALTER TABLE mesh_tasks ADD COLUMN selected_mode TEXT NOT NULL DEFAULT '';
    `,
  },
];

let cachedSqlJs: Promise<SqlJsStatic> | null = null;

async function loadSqlJs(wasmPath?: string): Promise<SqlJsStatic> {
  if (!cachedSqlJs) {
    cachedSqlJs = initSqlJs({
      locateFile: (file: string) => {
        if (wasmPath && fs.existsSync(wasmPath)) {
          return wasmPath;
        }
        const candidates = [
          path.join(process.resourcesPath ?? '', file),
          path.join(process.cwd(), 'node_modules', 'sql.js', 'dist', file),
          path.join(__dirname, '..', '..', '..', 'node_modules', 'sql.js', 'dist', file),
        ];
        for (const candidate of candidates) {
          if (candidate && fs.existsSync(candidate)) {
            return candidate;
          }
        }
        return file;
      },
    });
  }
  return cachedSqlJs;
}

export class LocalDatabase {
  private db!: SqlJsDatabase;
  private closed = false;
  private readonly dbPath: string;
  private readonly wasmPath?: string;

  constructor(options: DatabaseOptions) {
    this.dbPath = options.dbPath;
    this.wasmPath = options.wasmPath;
  }

  async init(): Promise<void> {
    const SQL = await loadSqlJs(this.wasmPath);
    const dir = path.dirname(this.dbPath);
    fs.mkdirSync(dir, { recursive: true });

    if (fs.existsSync(this.dbPath)) {
      const fileBytes = fs.readFileSync(this.dbPath);
      this.db = new SQL.Database(fileBytes);
    } else {
      this.db = new SQL.Database();
    }

    this.db.run('PRAGMA foreign_keys = ON;');
    this.applyMigrations();
    this.persist();
  }

  private applyMigrations(): void {
    this.db.run(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL
      );
    `);

    const appliedRows = this.queryAll<{ version: number }>('SELECT version FROM schema_migrations');
    const applied = new Set(appliedRows.map((r) => r.version));

    for (const migration of MIGRATIONS) {
      if (applied.has(migration.version)) {
        continue;
      }
      this.db.run('BEGIN TRANSACTION;');
      try {
        this.db.run(migration.sql);
        this.db.run('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)', [
          migration.version,
          new Date().toISOString(),
        ]);
        this.db.run('COMMIT;');
      } catch (err) {
        this.db.run('ROLLBACK;');
        throw err;
      }
    }
  }

  persist(): void {
    if (!this.db || this.closed) return;
    const data = this.db.export();
    const tmpPath = `${this.dbPath}.tmp`;
    fs.writeFileSync(tmpPath, Buffer.from(data));
    fs.renameSync(tmpPath, this.dbPath);
  }

  close(): void {
    if (this.db && !this.closed) {
      this.persist();
      this.closed = true;
      this.db.close();
    }
  }

  wipeAll(): void {
    this.db.run('BEGIN TRANSACTION;');
    try {
      const tables = [
        'messages',
        'chats',
        'automations',
        'agent_runs',
        'agent_events',
        'mesh_meta',
        'mesh_schedule',
        'mesh_grades',
        'mesh_tasks',
        'mesh_textbooks',
        'app_settings',
      ];
      for (const table of tables) {
        this.db.run(`DELETE FROM ${table}`);
      }
      this.db.run('COMMIT;');
      this.persist();
    } catch (err) {
      this.db.run('ROLLBACK;');
      throw err;
    }
  }

  private queryAll<T>(sql: string, params: unknown[] = []): T[] {
    if (!this.db || this.closed) return [];
    const stmt = this.db.prepare(sql);
    stmt.bind(params as (string | number | null | Uint8Array)[]);
    const rows: T[] = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject() as unknown as T);
    }
    stmt.free();
    return rows;
  }

  private queryOne<T>(sql: string, params: unknown[] = []): T | null {
    const rows = this.queryAll<T>(sql, params);
    return rows[0] ?? null;
  }

  // --- Settings ---
  getSettings(): AppSettings {
    const row = this.queryOne<{ value_json: string }>(
      'SELECT value_json FROM app_settings WHERE key = ?',
      ['main']
    );
    if (!row) {
      return structuredClone(DEFAULT_SETTINGS);
    }
    try {
      const parsed = JSON.parse(row.value_json) as Partial<AppSettings>;
      return {
        ...DEFAULT_SETTINGS,
        ...parsed,
        autonomousPermissions: {
          ...DEFAULT_SETTINGS.autonomousPermissions,
          ...(parsed.autonomousPermissions ?? {}),
        },
        api: {
          ...DEFAULT_SETTINGS.api,
          ...(parsed.api ?? {}),
        },
        notifications: {
          ...DEFAULT_SETTINGS.notifications,
          ...(parsed.notifications ?? {}),
        },
        system: {
          ...DEFAULT_SETTINGS.system,
          ...(parsed.system ?? {}),
        },
      };
    } catch {
      return structuredClone(DEFAULT_SETTINGS);
    }
  }

  saveSettings(settings: AppSettings): AppSettings {
    const now = new Date().toISOString();
    this.db.run(
      `INSERT INTO app_settings (key, value_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
      ['main', JSON.stringify(settings), now]
    );
    this.persist();
    return settings;
  }

  // --- Chats ---
  listChats(): ChatThread[] {
    const rows = this.queryAll<{
      id: string;
      title: string;
      pinned: number;
      last_task_summary: string | null;
      created_at: string;
      last_activity_at: string;
    }>('SELECT * FROM chats ORDER BY pinned DESC, last_activity_at DESC');

    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      pinned: Boolean(r.pinned),
      lastTaskSummary: r.last_task_summary,
      createdAt: r.created_at,
      lastActivityAt: r.last_activity_at,
    }));
  }

  createChat(id: string, title: string): ChatThread {
    const now = new Date().toISOString();
    this.db.run(
      'INSERT INTO chats (id, title, pinned, last_task_summary, created_at, last_activity_at) VALUES (?, ?, 0, NULL, ?, ?)',
      [id, title, now, now]
    );
    this.persist();
    return {
      id,
      title,
      pinned: false,
      lastTaskSummary: null,
      createdAt: now,
      lastActivityAt: now,
    };
  }

  renameChat(chatId: string, title: string): ChatThread | null {
    this.db.run('UPDATE chats SET title = ? WHERE id = ?', [title, chatId]);
    this.persist();
    return this.getChat(chatId);
  }

  togglePinChat(chatId: string): ChatThread | null {
    const existing = this.getChat(chatId);
    if (!existing) return null;
    this.db.run('UPDATE chats SET pinned = ? WHERE id = ?', [existing.pinned ? 0 : 1, chatId]);
    this.persist();
    return this.getChat(chatId);
  }

  touchChat(chatId: string, summary?: string): void {
    const now = new Date().toISOString();
    if (summary !== undefined) {
      this.db.run('UPDATE chats SET last_activity_at = ?, last_task_summary = ? WHERE id = ?', [
        now,
        redactSecrets(summary).slice(0, 140),
        chatId,
      ]);
    } else {
      this.db.run('UPDATE chats SET last_activity_at = ? WHERE id = ?', [now, chatId]);
    }
    this.persist();
  }

  getChat(chatId: string): ChatThread | null {
    const r = this.queryOne<{
      id: string;
      title: string;
      pinned: number;
      last_task_summary: string | null;
      created_at: string;
      last_activity_at: string;
    }>('SELECT * FROM chats WHERE id = ?', [chatId]);
    if (!r) return null;
    return {
      id: r.id,
      title: r.title,
      pinned: Boolean(r.pinned),
      lastTaskSummary: r.last_task_summary,
      createdAt: r.created_at,
      lastActivityAt: r.last_activity_at,
    };
  }

  deleteChat(chatId: string): void {
    this.db.run('DELETE FROM messages WHERE chat_id = ?', [chatId]);
    this.db.run('DELETE FROM chats WHERE id = ?', [chatId]);
    this.persist();
  }

  // --- Messages ---
  listMessages(chatId: string): ChatMessage[] {
    const rows = this.queryAll<{
      id: string;
      chat_id: string;
      role: 'user' | 'assistant' | 'system';
      content: string;
      attachments_json: string | null;
      created_at: string;
    }>('SELECT * FROM messages WHERE chat_id = ? ORDER BY created_at ASC', [chatId]);

    return rows.map((r) => ({
      id: r.id,
      chatId: r.chat_id,
      role: r.role,
      content: r.content,
      createdAt: r.created_at,
      attachments: r.attachments_json ? JSON.parse(r.attachments_json) : undefined,
    }));
  }

  addMessage(msg: ChatMessage): ChatMessage {
    const safeContent = redactSecrets(msg.content);
    this.db.run(
      'INSERT INTO messages (id, chat_id, role, content, attachments_json, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [
        msg.id,
        msg.chatId,
        msg.role,
        safeContent,
        msg.attachments ? JSON.stringify(msg.attachments) : null,
        msg.createdAt,
      ]
    );
    this.touchChat(msg.chatId, msg.role === 'user' ? safeContent : undefined);
    return { ...msg, content: safeContent };
  }

  updateMessage(id: string, content: string, attachments?: ChatMessage['attachments']): void {
    const safeContent = redactSecrets(content);
    this.db.run('UPDATE messages SET content = ?, attachments_json = ? WHERE id = ?', [
      safeContent,
      attachments ? JSON.stringify(attachments) : null,
      id,
    ]);
    this.persist();
  }

  // --- Automations ---
  listAutomations(): AutomationRule[] {
    const rows = this.queryAll<{
      id: string;
      name: string;
      command: string;
      schedule_json: string;
      target_site: string;
      subject_filter: string | null;
      status: AutomationRule['status'];
      last_run_at: string | null;
      next_run_at: string | null;
      last_error: string | null;
      created_at: string;
      updated_at: string;
    }>('SELECT * FROM automations ORDER BY created_at DESC');

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      command: r.command,
      schedule: JSON.parse(r.schedule_json),
      targetSite: r.target_site,
      subjectFilter: r.subject_filter,
      status: r.status,
      lastRunAt: r.last_run_at,
      nextRunAt: r.next_run_at,
      lastError: r.last_error,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  upsertAutomation(rule: AutomationRule): AutomationRule {
    this.db.run(
      `INSERT INTO automations (
        id, name, command, schedule_json, target_site, subject_filter,
        status, last_run_at, next_run_at, last_error, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        command = excluded.command,
        schedule_json = excluded.schedule_json,
        target_site = excluded.target_site,
        subject_filter = excluded.subject_filter,
        status = excluded.status,
        last_run_at = excluded.last_run_at,
        next_run_at = excluded.next_run_at,
        last_error = excluded.last_error,
        updated_at = excluded.updated_at`,
      [
        rule.id,
        rule.name,
        rule.command,
        JSON.stringify(rule.schedule),
        rule.targetSite,
        rule.subjectFilter,
        rule.status,
        rule.lastRunAt,
        rule.nextRunAt,
        rule.lastError,
        rule.createdAt,
        rule.updatedAt,
      ]
    );
    this.persist();
    return rule;
  }

  deleteAutomation(id: string): void {
    this.db.run('DELETE FROM automations WHERE id = ?', [id]);
    this.persist();
  }

  // --- Agent Runs & Events ---
  createAgentRun(run: {
    id: string;
    chatId: string | null;
    automationId: string | null;
    goal: string;
    status: string;
    startedAt: string;
  }): void {
    this.db.run(
      'INSERT INTO agent_runs (id, chat_id, automation_id, goal, status, started_at) VALUES (?, ?, ?, ?, ?, ?)',
      [run.id, run.chatId, run.automationId, redactSecrets(run.goal), run.status, run.startedAt]
    );
    this.persist();
  }

  updateAgentRun(
    id: string,
    patch: {
      status?: string;
      activeSite?: string | null;
      waitingReason?: string | null;
      errorMessage?: string | null;
      finishedAt?: string | null;
    }
  ): void {
    const sets: string[] = [];
    const params: unknown[] = [];
    if (patch.status !== undefined) {
      sets.push('status = ?');
      params.push(patch.status);
    }
    if (patch.activeSite !== undefined) {
      sets.push('active_site = ?');
      params.push(patch.activeSite);
    }
    if (patch.waitingReason !== undefined) {
      sets.push('waiting_reason = ?');
      params.push(patch.waitingReason);
    }
    if (patch.errorMessage !== undefined) {
      sets.push('error_message = ?');
      params.push(patch.errorMessage ? redactSecrets(patch.errorMessage) : null);
    }
    if (patch.finishedAt !== undefined) {
      sets.push('finished_at = ?');
      params.push(patch.finishedAt);
    }
    if (sets.length === 0) return;
    params.push(id);
    this.db.run(
      `UPDATE agent_runs SET ${sets.join(', ')} WHERE id = ?`,
      params as (string | number | null | Uint8Array)[]
    );
    this.persist();
  }

  addAgentEvent(event: AgentEvent): void {
    const summary = event.sensitive
      ? '[Скрыто политикой безопасности]'
      : redactSecrets(event.summary);
    this.db.run(
      'INSERT INTO agent_events (id, run_id, timestamp, kind, tool, site, summary, sensitive) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [
        event.id,
        event.runId,
        event.timestamp,
        event.kind,
        event.tool ?? null,
        event.site ?? null,
        summary,
        event.sensitive ? 1 : 0,
      ]
    );
    this.persist();
  }

  listRecentAgentEvents(limit = 100): AgentEvent[] {
    const rows = this.queryAll<{
      id: string;
      run_id: string;
      timestamp: string;
      kind: AgentEvent['kind'];
      tool: string | null;
      site: string | null;
      summary: string;
      sensitive: number;
    }>('SELECT * FROM agent_events ORDER BY timestamp DESC LIMIT ?', [limit]);

    return rows.map((r) => ({
      id: r.id,
      runId: r.run_id,
      timestamp: r.timestamp,
      kind: r.kind,
      tool: r.tool ?? undefined,
      site: r.site ?? undefined,
      summary: r.summary,
      sensitive: Boolean(r.sensitive),
    }));
  }

  // --- MESH Snapshot ---
  getMeshSnapshot(): MeshSnapshot {
    const meta = this.queryOne<{
      connected: number;
      account_name: string | null;
      last_synced_at: string | null;
      source_url: string | null;
      sync_error: string | null;
      student_id: string | null;
      profile_id: string | null;
      profile_role: string | null;
      class_name: string | null;
      school_name: string | null;
    }>('SELECT * FROM mesh_meta WHERE id = 1');

    const schedule = this.queryAll<{
      id: string;
      date: string;
      lesson_number: number;
      start_time: string;
      end_time: string;
      subject: string;
      room: string;
      teacher: string;
      topic: string;
      homework_summary: string;
      source_url: string;
    }>('SELECT * FROM mesh_schedule ORDER BY date ASC, lesson_number ASC').map<MeshScheduleItem>((r) => ({
      id: r.id,
      date: r.date,
      lessonNumber: r.lesson_number,
      startTime: r.start_time,
      endTime: r.end_time,
      subject: r.subject,
      room: r.room,
      teacher: r.teacher,
      topic: r.topic,
      homeworkSummary: r.homework_summary,
      sourceUrl: r.source_url,
    }));

    const grades = this.queryAll<{
      id: string;
      date: string;
      subject: string;
      value: string;
      weight: number;
      comment: string;
      work_type: string;
      source_url: string;
    }>('SELECT * FROM mesh_grades ORDER BY date DESC').map<MeshGradeItem>((r) => ({
      id: r.id,
      date: r.date,
      subject: r.subject,
      value: r.value,
      weight: r.weight,
      comment: r.comment,
      workType: r.work_type,
      sourceUrl: r.source_url,
    }));

    const tasks = this.queryAll<{
      id: string;
      subject: string;
      title: string;
      description: string;
      due_date: string;
      is_cdz: number;
      status: MeshTaskItem['status'];
      source_url: string;
      homework_entry_id: string;
      material_uuid: string;
      selected_mode: string;
    }>('SELECT * FROM mesh_tasks ORDER BY due_date ASC').map<MeshTaskItem>((r) => ({
      id: r.id,
      subject: r.subject,
      title: r.title,
      description: r.description,
      dueDate: r.due_date,
      isCdz: Boolean(r.is_cdz),
      status: r.status,
      sourceUrl: r.source_url,
      homeworkEntryId: r.homework_entry_id || undefined,
      materialUuid: r.material_uuid || undefined,
      selectedMode: r.selected_mode || undefined,
    }));

    const textbooks = this.queryAll<{
      id: string;
      subject: string;
      title: string;
      author: string;
      url: string;
    }>('SELECT * FROM mesh_textbooks ORDER BY subject ASC').map<MeshTextbookItem>((r) => ({
      id: r.id,
      subject: r.subject,
      title: r.title,
      author: r.author,
      url: r.url,
    }));

    return {
      connected: Boolean(meta?.connected),
      accountName: meta?.account_name ?? null,
      lastSyncedAt: meta?.last_synced_at ?? null,
      sourceUrl: meta?.source_url ?? null,
      syncError: meta?.sync_error ?? null,
      studentId: meta?.student_id ?? null,
      profileId: meta?.profile_id ?? null,
      profileRole: meta?.profile_role ?? null,
      className: meta?.class_name ?? null,
      schoolName: meta?.school_name ?? null,
      schedule,
      grades,
      tasks,
      textbooks,
    };
  }

  saveMeshSnapshot(snapshot: MeshSnapshot): MeshSnapshot {
    this.db.run('BEGIN TRANSACTION;');
    try {
      this.db.run(
        `INSERT INTO mesh_meta (id, connected, account_name, last_synced_at, source_url, sync_error, student_id, profile_id, profile_role, class_name, school_name)
         VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           connected = excluded.connected,
           account_name = excluded.account_name,
           last_synced_at = excluded.last_synced_at,
           source_url = excluded.source_url,
           sync_error = excluded.sync_error,
           student_id = excluded.student_id,
           profile_id = excluded.profile_id,
           profile_role = excluded.profile_role,
           class_name = excluded.class_name,
           school_name = excluded.school_name`,
        [
          snapshot.connected ? 1 : 0,
          snapshot.accountName,
          snapshot.lastSyncedAt,
          snapshot.sourceUrl,
          snapshot.syncError,
          snapshot.studentId ?? null,
          snapshot.profileId ?? null,
          snapshot.profileRole ?? null,
          snapshot.className ?? null,
          snapshot.schoolName ?? null,
        ]
      );

      this.db.run('DELETE FROM mesh_schedule');
      for (const item of snapshot.schedule) {
        this.db.run(
          `INSERT INTO mesh_schedule (id, date, lesson_number, start_time, end_time, subject, room, teacher, topic, homework_summary, source_url)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            item.id,
            item.date,
            item.lessonNumber,
            item.startTime,
            item.endTime,
            item.subject,
            item.room,
            item.teacher,
            item.topic,
            item.homeworkSummary,
            item.sourceUrl,
          ]
        );
      }

      this.db.run('DELETE FROM mesh_grades');
      for (const item of snapshot.grades) {
        this.db.run(
          `INSERT INTO mesh_grades (id, date, subject, value, weight, comment, work_type, source_url)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            item.id,
            item.date,
            item.subject,
            item.value,
            item.weight,
            item.comment,
            item.workType,
            item.sourceUrl,
          ]
        );
      }

      this.db.run('DELETE FROM mesh_tasks');
      for (const item of snapshot.tasks) {
        this.db.run(
          `INSERT INTO mesh_tasks (id, subject, title, description, due_date, is_cdz, status, source_url, homework_entry_id, material_uuid, selected_mode)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            item.id,
            item.subject,
            item.title,
            item.description,
            item.dueDate,
            item.isCdz ? 1 : 0,
            item.status,
            item.sourceUrl,
            item.homeworkEntryId ?? '',
            item.materialUuid ?? '',
            item.selectedMode ?? '',
          ]
        );
      }

      this.db.run('DELETE FROM mesh_textbooks');
      for (const item of snapshot.textbooks) {
        this.db.run(
          `INSERT INTO mesh_textbooks (id, subject, title, author, url)
           VALUES (?, ?, ?, ?, ?)`,
          [item.id, item.subject, item.title, item.author, item.url]
        );
      }

      this.db.run('COMMIT;');
      this.persist();
    } catch (err) {
      this.db.run('ROLLBACK;');
      throw err;
    }
    return this.getMeshSnapshot();
  }
}
