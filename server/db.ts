import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { EventType, FocusEvent, Session, SessionStatus, Student, StudentStatus } from '../shared/types.js';

const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const dbPath = path.join(DATA_DIR, 'focusguard.db');
const db = new DatabaseSync(dbPath);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL DEFAULT '',
    target_url TEXT NOT NULL,
    duration_minutes INTEGER NOT NULL,
    grace_period_seconds INTEGER NOT NULL DEFAULT 3,
    require_fullscreen INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'waiting',
    started_at INTEGER,
    ends_at INTEGER,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS students (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    tab_out_count INTEGER NOT NULL DEFAULT 0,
    fullscreen_exit_count INTEGER NOT NULL DEFAULT 0,
    total_away_seconds INTEGER NOT NULL DEFAULT 0,
    last_away_at INTEGER,
    joined_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    student_id TEXT NOT NULL,
    type TEXT NOT NULL,
    duration_seconds INTEGER,
    timestamp INTEGER NOT NULL,
    FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE,
    FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_sessions_code ON sessions(code);
  CREATE INDEX IF NOT EXISTS idx_students_session ON students(session_id);
  CREATE INDEX IF NOT EXISTS idx_events_session ON events(session_id, timestamp DESC);
  CREATE INDEX IF NOT EXISTS idx_events_student ON events(student_id, timestamp DESC);
`);

// Unambiguous uppercase alphanumeric characters (excludes O/0, I/1/L)
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function normalizeCode(raw: string): string {
  const cleaned = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  if (cleaned.length === 6) {
    return `${cleaned.slice(0, 3)}-${cleaned.slice(3)}`;
  }
  return cleaned;
}

export function generateUniqueCode(): string {
  const existsStmt = db.prepare('SELECT 1 FROM sessions WHERE code = ?');
  for (let attempt = 0; attempt < 25; attempt++) {
    let raw = '';
    const bytes = crypto.randomBytes(6);
    for (let i = 0; i < 6; i++) {
      raw += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    }
    const formatted = `${raw.slice(0, 3)}-${raw.slice(3)}`;
    if (!existsStmt.get(formatted)) {
      return formatted;
    }
  }
  throw new Error('Failed to generate unique session code');
}

function mapSession(row: Record<string, unknown>): Session {
  return {
    id: String(row.id),
    code: String(row.code),
    title: String(row.title ?? ''),
    targetUrl: String(row.target_url),
    durationMinutes: Number(row.duration_minutes),
    gracePeriodSeconds: Number(row.grace_period_seconds),
    requireFullscreen: Boolean(row.require_fullscreen),
    status: String(row.status) as SessionStatus,
    startedAt: row.started_at != null ? Number(row.started_at) : null,
    endsAt: row.ends_at != null ? Number(row.ends_at) : null,
    createdAt: Number(row.created_at),
  };
}

function mapStudent(row: Record<string, unknown>): Student {
  return {
    id: String(row.id),
    sessionId: String(row.session_id),
    name: String(row.name),
    status: String(row.status) as StudentStatus,
    tabOutCount: Number(row.tab_out_count),
    fullscreenExitCount: Number(row.fullscreen_exit_count),
    totalAwaySeconds: Number(row.total_away_seconds),
    lastAwayAt: row.last_away_at != null ? Number(row.last_away_at) : null,
    joinedAt: Number(row.joined_at),
    lastSeenAt: Number(row.last_seen_at),
  };
}

function mapEvent(row: Record<string, unknown>): FocusEvent {
  return {
    id: String(row.id),
    sessionId: String(row.session_id),
    studentId: String(row.student_id),
    type: String(row.type) as EventType,
    durationSeconds: row.duration_seconds != null ? Number(row.duration_seconds) : null,
    timestamp: Number(row.timestamp),
  };
}

export function createSession(input: {
  title: string;
  targetUrl: string;
  durationMinutes: number;
  gracePeriodSeconds: number;
  requireFullscreen: boolean;
}): Session {
  const id = crypto.randomUUID();
  const code = generateUniqueCode();
  const now = Date.now();

  db.prepare(
    `INSERT INTO sessions (id, code, title, target_url, duration_minutes, grace_period_seconds, require_fullscreen, status, started_at, ends_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'waiting', NULL, NULL, ?)`
  ).run(
    id,
    code,
    input.title,
    input.targetUrl,
    input.durationMinutes,
    input.gracePeriodSeconds,
    input.requireFullscreen ? 1 : 0,
    now
  );

  return getSessionById(id)!;
}

export function getSessionByCode(rawCode: string): Session | null {
  const code = normalizeCode(rawCode);
  const row = db.prepare('SELECT * FROM sessions WHERE code = ?').get(code) as Record<string, unknown> | undefined;
  return row ? mapSession(row) : null;
}

export function getSessionById(id: string): Session | null {
  const row = db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return row ? mapSession(row) : null;
}

export function getActiveSessions(): Session[] {
  const rows = db.prepare("SELECT * FROM sessions WHERE status = 'active'").all() as Record<string, unknown>[];
  return rows.map(mapSession);
}

export function updateSessionState(
  sessionId: string,
  updates: { status?: SessionStatus; startedAt?: number | null; endsAt?: number | null }
): Session | null {
  const existing = getSessionById(sessionId);
  if (!existing) return null;

  const nextStatus = updates.status ?? existing.status;
  const nextStartedAt = updates.startedAt !== undefined ? updates.startedAt : existing.startedAt;
  const nextEndsAt = updates.endsAt !== undefined ? updates.endsAt : existing.endsAt;

  db.prepare('UPDATE sessions SET status = ?, started_at = ?, ends_at = ? WHERE id = ?').run(
    nextStatus,
    nextStartedAt,
    nextEndsAt,
    sessionId
  );

  return getSessionById(sessionId);
}

export function createStudent(sessionId: string, name: string): Student {
  const id = crypto.randomUUID();
  const now = Date.now();
  db.prepare(
    `INSERT INTO students (id, session_id, name, status, tab_out_count, fullscreen_exit_count, total_away_seconds, last_away_at, joined_at, last_seen_at)
     VALUES (?, ?, ?, 'active', 0, 0, 0, NULL, ?, ?)`
  ).run(id, sessionId, name.trim(), now, now);

  return getStudentById(id)!;
}

export function getStudentById(studentId: string): Student | null {
  const row = db.prepare('SELECT * FROM students WHERE id = ?').get(studentId) as Record<string, unknown> | undefined;
  return row ? mapStudent(row) : null;
}

export function getStudentsBySession(sessionId: string): Student[] {
  const rows = db
    .prepare('SELECT * FROM students WHERE session_id = ? ORDER BY joined_at ASC')
    .all(sessionId) as Record<string, unknown>[];
  return rows.map(mapStudent);
}

export function updateStudent(
  studentId: string,
  updates: Partial<{
    status: StudentStatus;
    tabOutCount: number;
    fullscreenExitCount: number;
    totalAwaySeconds: number;
    lastAwayAt: number | null;
    lastSeenAt: number;
  }>
): Student | null {
  const existing = getStudentById(studentId);
  if (!existing) return null;

  const next = {
    status: updates.status ?? existing.status,
    tabOutCount: updates.tabOutCount ?? existing.tabOutCount,
    fullscreenExitCount: updates.fullscreenExitCount ?? existing.fullscreenExitCount,
    totalAwaySeconds: updates.totalAwaySeconds ?? existing.totalAwaySeconds,
    lastAwayAt: updates.lastAwayAt !== undefined ? updates.lastAwayAt : existing.lastAwayAt,
    lastSeenAt: updates.lastSeenAt ?? existing.lastSeenAt,
  };

  db.prepare(
    `UPDATE students
     SET status = ?, tab_out_count = ?, fullscreen_exit_count = ?, total_away_seconds = ?, last_away_at = ?, last_seen_at = ?
     WHERE id = ?`
  ).run(
    next.status,
    next.tabOutCount,
    next.fullscreenExitCount,
    next.totalAwaySeconds,
    next.lastAwayAt,
    next.lastSeenAt,
    studentId
  );

  return getStudentById(studentId);
}

export function createEvent(input: {
  sessionId: string;
  studentId: string;
  type: EventType;
  durationSeconds?: number | null;
  timestamp?: number;
}): FocusEvent {
  const id = crypto.randomUUID();
  const ts = input.timestamp ?? Date.now();
  const dur = input.durationSeconds !== undefined ? input.durationSeconds : null;

  db.prepare(
    `INSERT INTO events (id, session_id, student_id, type, duration_seconds, timestamp)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(id, input.sessionId, input.studentId, input.type, dur, ts);

  return {
    id,
    sessionId: input.sessionId,
    studentId: input.studentId,
    type: input.type,
    durationSeconds: dur,
    timestamp: ts,
  };
}

export function updateEventDuration(eventId: string, durationSeconds: number): FocusEvent | null {
  db.prepare('UPDATE events SET duration_seconds = ? WHERE id = ?').run(durationSeconds, eventId);
  const row = db.prepare('SELECT * FROM events WHERE id = ?').get(eventId) as Record<string, unknown> | undefined;
  return row ? mapEvent(row) : null;
}

export function getEventsBySession(sessionId: string): FocusEvent[] {
  const rows = db
    .prepare('SELECT * FROM events WHERE session_id = ? ORDER BY timestamp DESC LIMIT 1000')
    .all(sessionId) as Record<string, unknown>[];
  return rows.map(mapEvent);
}
