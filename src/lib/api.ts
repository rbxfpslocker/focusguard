import type { EmbedCheckResult, Session, SessionSnapshot, Student } from '../../shared/types';

export function formatCodeInput(raw: string): string {
  const cleaned = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  if (cleaned.length > 3) {
    return `${cleaned.slice(0, 3)}-${cleaned.slice(3)}`;
  }
  return cleaned;
}

export function normalizeTargetUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/')) return trimmed;
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

export async function createSessionApi(payload: {
  title?: string;
  targetUrl: string;
  durationMinutes: number;
  gracePeriodSeconds: number;
  requireFullscreen: boolean;
}): Promise<{ session: Session; serverTime: number }> {
  const res = await fetch('/api/sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to create session');
  return data;
}

export async function getSessionApi(code: string): Promise<SessionSnapshot> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(code)}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Session not found');
  return data;
}

export async function startSessionApi(code: string): Promise<{ session: Session; serverTime: number }> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(code)}/start`, { method: 'POST' });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to start session');
  return data;
}

export async function extendSessionApi(code: string, minutes = 5): Promise<{ session: Session; serverTime: number }> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(code)}/extend`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ minutes }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to extend session');
  return data;
}

export async function endSessionApi(code: string): Promise<{ session: Session; serverTime: number }> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(code)}/end`, { method: 'POST' });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to end session');
  return data;
}

export async function joinSessionApi(
  code: string,
  payload: { name: string; existingStudentId?: string | null }
): Promise<{ session: Session; student: Student; serverTime: number }> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(code)}/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    const err = new Error(data.error || 'Could not join session') as Error & { status?: number; session?: Session };
    err.status = res.status;
    err.session = data.session;
    throw err;
  }
  return data;
}

export async function checkEmbedApi(url: string): Promise<EmbedCheckResult> {
  const res = await fetch(`/api/check-embed?url=${encodeURIComponent(url)}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to test URL');
  return data;
}

// Teacher local session history
export interface SavedTeacherSession {
  code: string;
  title: string;
  targetUrl: string;
  createdAt: number;
}

const TEACHER_HISTORY_KEY = 'focusguard:teacher-history';

export function getTeacherHistory(): SavedTeacherSession[] {
  try {
    const raw = localStorage.getItem(TEACHER_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveTeacherSessionToHistory(session: Session) {
  try {
    const existing = getTeacherHistory().filter((item) => item.code !== session.code);
    const updated: SavedTeacherSession[] = [
      {
        code: session.code,
        title: session.title,
        targetUrl: session.targetUrl,
        createdAt: session.createdAt,
      },
      ...existing,
    ].slice(0, 8);
    localStorage.setItem(TEACHER_HISTORY_KEY, JSON.stringify(updated));
  } catch {
    // ignore storage quota issues
  }
}

export function removeTeacherSessionFromHistory(code: string) {
  try {
    const updated = getTeacherHistory().filter((item) => item.code !== code);
    localStorage.setItem(TEACHER_HISTORY_KEY, JSON.stringify(updated));
  } catch {
    // ignore
  }
}

// Student identity persistence per session code (survives page refresh without duplicate entries)
export interface StoredStudentIdentity {
  studentId: string;
  name: string;
}

function studentStorageKey(code: string): string {
  return `focusguard:student:${formatCodeInput(code)}`;
}

export function getStoredStudentIdentity(code: string): StoredStudentIdentity | null {
  try {
    const raw = sessionStorage.getItem(studentStorageKey(code));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredStudentIdentity;
    if (parsed?.studentId && parsed?.name) return parsed;
    return null;
  } catch {
    return null;
  }
}

export function saveStoredStudentIdentity(code: string, identity: StoredStudentIdentity) {
  try {
    sessionStorage.setItem(studentStorageKey(code), JSON.stringify(identity));
  } catch {
    // ignore
  }
}
