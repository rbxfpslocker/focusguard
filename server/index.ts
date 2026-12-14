import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import express from 'express';
import cors from 'cors';
import { WebSocketServer, WebSocket } from 'ws';
import {
  createEvent,
  createSession,
  createStudent,
  getActiveSessions,
  getEventsBySession,
  getSessionByCode,
  getSessionById,
  getStudentById,
  getStudentsBySession,
  normalizeCode,
  updateEventDuration,
  updateSessionState,
  updateStudent,
} from './db.js';
import type {
  ClientWsMessage,
  EmbedCheckResult,
  ServerWsMessage,
  Session,
  SessionSnapshot,
  Student,
  TeacherAlert,
} from '../shared/types.js';

const PORT = Number(process.env.PORT ?? 3001);
const app = express();

app.use(cors());
app.use(express.json());
app.use(express.text({ type: 'text/plain' }));

// Track live WebSocket connections per session
interface ClientSocketMeta {
  ws: WebSocket;
  role: 'teacher' | 'student';
  sessionId: string;
  studentId?: string;
}

interface PendingAwayTracker {
  sessionId: string;
  studentId: string;
  startedAt: number;
  graceTimer: ReturnType<typeof setTimeout> | null;
  confirmed: boolean;
  tabOutEventId: string | null;
}

const sessionClients = new Map<string, Set<ClientSocketMeta>>();
const socketMeta = new Map<WebSocket, ClientSocketMeta>();
const studentSockets = new Map<string, Set<WebSocket>>();
const awayTrackers = new Map<string, PendingAwayTracker>();
const disconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();

function sendJson(ws: WebSocket, msg: ServerWsMessage) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

function broadcastToSession(sessionId: string, msg: ServerWsMessage, roleFilter?: 'teacher' | 'student') {
  const clients = sessionClients.get(sessionId);
  if (!clients) return;
  const serialized = JSON.stringify(msg);
  for (const client of clients) {
    if (roleFilter && client.role !== roleFilter) continue;
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(serialized);
    }
  }
}

function enrichStudent(student: Student): Student {
  const tracker = awayTrackers.get(student.id);
  return {
    ...student,
    inGracePeriod: Boolean(tracker && !tracker.confirmed),
  };
}

function buildSnapshot(session: Session): SessionSnapshot {
  const students = getStudentsBySession(session.id).map(enrichStudent);
  const events = getEventsBySession(session.id);
  return {
    session,
    students,
    events,
    serverTime: Date.now(),
  };
}

function emitAlert(sessionId: string, alert: Omit<TeacherAlert, 'id'>) {
  const fullAlert: TeacherAlert = {
    id: crypto.randomUUID(),
    ...alert,
  };
  broadcastToSession(sessionId, { type: 'alert', payload: fullAlert }, 'teacher');
}

function finalizeAwayOnSessionEndOrDisconnect(studentId: string, reason: 'session_end' | 'disconnect') {
  const tracker = awayTrackers.get(studentId);
  if (!tracker) return;

  if (tracker.graceTimer) {
    clearTimeout(tracker.graceTimer);
    tracker.graceTimer = null;
  }
  awayTrackers.delete(studentId);

  const student = getStudentById(studentId);
  if (!student) return;

  const now = Date.now();
  const elapsedSeconds = Math.max(1, Math.round((now - tracker.startedAt) / 1000));

  if (tracker.confirmed) {
    const updatedStudent = updateStudent(studentId, {
      status: reason === 'disconnect' ? 'disconnected' : 'active',
      totalAwaySeconds: student.totalAwaySeconds + elapsedSeconds,
      lastAwayAt: null,
      lastSeenAt: now,
    });
    if (tracker.tabOutEventId) {
      const updatedEvent = updateEventDuration(tracker.tabOutEventId, elapsedSeconds);
      if (updatedEvent) {
        broadcastToSession(tracker.sessionId, {
          type: 'event_created',
          payload: { event: updatedEvent, serverTime: now },
        });
      }
    }
    if (updatedStudent) {
      broadcastToSession(tracker.sessionId, {
        type: 'student_updated',
        payload: { student: enrichStudent(updatedStudent), serverTime: now },
      });
    }
  } else {
    const updatedStudent = updateStudent(studentId, {
      status: reason === 'disconnect' ? 'disconnected' : 'active',
      lastAwayAt: null,
      lastSeenAt: now,
    });
    if (updatedStudent) {
      broadcastToSession(tracker.sessionId, {
        type: 'student_updated',
        payload: { student: enrichStudent(updatedStudent), serverTime: now },
      });
    }
  }
}

function endSessionNow(sessionId: string): Session | null {
  const session = getSessionById(sessionId);
  if (!session || session.status === 'ended') return session;

  const now = Date.now();
  const updated = updateSessionState(sessionId, {
    status: 'ended',
    endsAt: session.endsAt && session.endsAt < now ? session.endsAt : now,
  });

  // Finalize any pending away states cleanly
  const students = getStudentsBySession(sessionId);
  for (const st of students) {
    if (awayTrackers.has(st.id)) {
      finalizeAwayOnSessionEndOrDisconnect(st.id, 'session_end');
    } else if (st.status === 'away') {
      const reset = updateStudent(st.id, { status: 'active', lastAwayAt: null });
      if (reset) {
        broadcastToSession(sessionId, {
          type: 'student_updated',
          payload: { student: enrichStudent(reset), serverTime: now },
        });
      }
    }
  }

  if (updated) {
    broadcastToSession(sessionId, {
      type: 'session_updated',
      payload: { session: updated, serverTime: now },
    });
  }

  return updated;
}

function checkSessionExpiry(session: Session): Session {
  if (session.status === 'active' && session.endsAt && Date.now() >= session.endsAt) {
    return endSessionNow(session.id) ?? session;
  }
  return session;
}

function confirmTabOut(studentId: string) {
  const tracker = awayTrackers.get(studentId);
  if (!tracker || tracker.confirmed) return;

  const session = getSessionById(tracker.sessionId);
  if (!session || session.status !== 'active') {
    if (tracker.graceTimer) clearTimeout(tracker.graceTimer);
    awayTrackers.delete(studentId);
    return;
  }

  const student = getStudentById(studentId);
  if (!student) return;

  tracker.confirmed = true;
  tracker.graceTimer = null;

  const now = Date.now();
  const updated = updateStudent(studentId, {
    status: 'away',
    tabOutCount: student.tabOutCount + 1,
    lastAwayAt: tracker.startedAt,
    lastSeenAt: now,
  });

  const event = createEvent({
    sessionId: tracker.sessionId,
    studentId,
    type: 'tab_out',
    durationSeconds: null,
    timestamp: tracker.startedAt,
  });
  tracker.tabOutEventId = event.id;

  if (updated) {
    broadcastToSession(tracker.sessionId, {
      type: 'student_updated',
      payload: { student: enrichStudent(updated), serverTime: now },
    });
  }

  broadcastToSession(tracker.sessionId, {
    type: 'event_created',
    payload: { event, serverTime: now },
  });

  emitAlert(tracker.sessionId, {
    sessionId: tracker.sessionId,
    studentId,
    studentName: student.name,
    type: 'tab_out',
    timestamp: now,
    message: `${student.name} tabbed out of the session`,
  });
}

function handleAwayStart(sessionId: string, studentId: string) {
  const session = getSessionById(sessionId);
  if (!session || session.status !== 'active') return;
  if (awayTrackers.has(studentId)) return;

  const student = getStudentById(studentId);
  if (!student || student.sessionId !== sessionId) return;

  const now = Date.now();
  const graceMs = Math.max(0, session.gracePeriodSeconds) * 1000;

  const tracker: PendingAwayTracker = {
    sessionId,
    studentId,
    startedAt: now,
    graceTimer: null,
    confirmed: false,
    tabOutEventId: null,
  };
  awayTrackers.set(studentId, tracker);

  const updated = updateStudent(studentId, {
    status: 'away',
    lastAwayAt: now,
    lastSeenAt: now,
  });

  if (updated) {
    broadcastToSession(sessionId, {
      type: 'student_updated',
      payload: { student: enrichStudent(updated), serverTime: now },
    });
  }

  if (graceMs === 0) {
    confirmTabOut(studentId);
  } else {
    tracker.graceTimer = setTimeout(() => {
      confirmTabOut(studentId);
    }, graceMs);
  }
}

function handleAwayEnd(sessionId: string, studentId: string) {
  const tracker = awayTrackers.get(studentId);
  const student = getStudentById(studentId);
  if (!student || student.sessionId !== sessionId) return;

  const session = getSessionById(sessionId);
  const now = Date.now();

  if (!tracker) {
    // Ensure student is active if somehow out of sync
    if (student.status === 'away') {
      const reset = updateStudent(studentId, {
        status: 'active',
        lastAwayAt: null,
        lastSeenAt: now,
      });
      if (reset) {
        broadcastToSession(sessionId, {
          type: 'student_updated',
          payload: { student: enrichStudent(reset), serverTime: now },
        });
      }
    }
    return;
  }

  if (tracker.graceTimer) {
    clearTimeout(tracker.graceTimer);
    tracker.graceTimer = null;
  }

  const elapsedMs = now - tracker.startedAt;
  const graceMs = Math.max(0, (session?.gracePeriodSeconds ?? 3) * 1000);

  // If the student exceeded grace period right as they returned (before timeout fired), confirm violation
  if (!tracker.confirmed && session?.status === 'active' && elapsedMs >= graceMs) {
    confirmTabOut(studentId);
  }

  const wasConfirmed = tracker.confirmed;
  const tabOutEventId = tracker.tabOutEventId;
  awayTrackers.delete(studentId);

  const latestStudent = getStudentById(studentId);
  if (!latestStudent) return;

  if (wasConfirmed) {
    const elapsedSeconds = Math.max(1, Math.round(elapsedMs / 1000));
    const updated = updateStudent(studentId, {
      status: 'active',
      totalAwaySeconds: latestStudent.totalAwaySeconds + elapsedSeconds,
      lastAwayAt: null,
      lastSeenAt: now,
    });

    if (tabOutEventId) {
      const updatedTabOut = updateEventDuration(tabOutEventId, elapsedSeconds);
      if (updatedTabOut) {
        broadcastToSession(sessionId, {
          type: 'event_created',
          payload: { event: updatedTabOut, serverTime: now },
        });
      }
    }

    const returnEvent = createEvent({
      sessionId,
      studentId,
      type: 'tab_return',
      durationSeconds: elapsedSeconds,
      timestamp: now,
    });

    if (updated) {
      broadcastToSession(sessionId, {
        type: 'student_updated',
        payload: { student: enrichStudent(updated), serverTime: now },
      });
    }

    broadcastToSession(sessionId, {
      type: 'event_created',
      payload: { event: returnEvent, serverTime: now },
    });
  } else {
    // Returned within grace period — no penalty!
    const updated = updateStudent(studentId, {
      status: 'active',
      lastAwayAt: null,
      lastSeenAt: now,
    });
    if (updated) {
      broadcastToSession(sessionId, {
        type: 'student_updated',
        payload: { student: enrichStudent(updated), serverTime: now },
      });
    }
  }
}

function handleFullscreenExit(sessionId: string, studentId: string) {
  const session = getSessionById(sessionId);
  if (!session || session.status !== 'active' || !session.requireFullscreen) return;

  const student = getStudentById(studentId);
  if (!student || student.sessionId !== sessionId) return;

  const now = Date.now();
  const updated = updateStudent(studentId, {
    fullscreenExitCount: student.fullscreenExitCount + 1,
    lastSeenAt: now,
  });

  const event = createEvent({
    sessionId,
    studentId,
    type: 'fullscreen_exit',
    durationSeconds: null,
    timestamp: now,
  });

  if (updated) {
    broadcastToSession(sessionId, {
      type: 'student_updated',
      payload: { student: enrichStudent(updated), serverTime: now },
    });
  }

  broadcastToSession(sessionId, {
    type: 'event_created',
    payload: { event, serverTime: now },
  });

  emitAlert(sessionId, {
    sessionId,
    studentId,
    studentName: student.name,
    type: 'fullscreen_exit',
    timestamp: now,
    message: `${student.name} exited fullscreen mode`,
  });
}

function markStudentDisconnected(sessionId: string, studentId: string) {
  const existingTimer = disconnectTimers.get(studentId);
  if (existingTimer) {
    clearTimeout(existingTimer);
    disconnectTimers.delete(studentId);
  }

  // If student reconnected on another socket, abort
  const activeSockets = studentSockets.get(studentId);
  if (activeSockets && activeSockets.size > 0) return;

  const session = getSessionById(sessionId);
  if (!session || session.status === 'ended') return;

  const student = getStudentById(studentId);
  if (!student || student.status === 'disconnected') return;

  const now = Date.now();

  if (awayTrackers.has(studentId)) {
    finalizeAwayOnSessionEndOrDisconnect(studentId, 'disconnect');
  } else {
    const updated = updateStudent(studentId, {
      status: 'disconnected',
      lastAwayAt: null,
      lastSeenAt: now,
    });
    if (updated) {
      broadcastToSession(sessionId, {
        type: 'student_updated',
        payload: { student: enrichStudent(updated), serverTime: now },
      });
    }
  }

  const event = createEvent({
    sessionId,
    studentId,
    type: 'disconnected',
    durationSeconds: null,
    timestamp: now,
  });

  broadcastToSession(sessionId, {
    type: 'event_created',
    payload: { event, serverTime: now },
  });

  if (session.status === 'active') {
    emitAlert(sessionId, {
      sessionId,
      studentId,
      studentName: student.name,
      type: 'disconnected',
      timestamp: now,
      message: `${student.name} disconnected from the session`,
    });
  }
}

function scheduleStudentDisconnect(sessionId: string, studentId: string, delayMs = 4000) {
  const existing = disconnectTimers.get(studentId);
  if (existing) clearTimeout(existing);

  const timer = setTimeout(() => {
    disconnectTimers.delete(studentId);
    markStudentDisconnected(sessionId, studentId);
  }, delayMs);

  disconnectTimers.set(studentId, timer);
}

function formatTargetUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error('Target website URL is required');
  if (trimmed.startsWith('/')) return trimmed;
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const parsed = new URL(withProto);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only HTTP and HTTPS URLs are supported');
  }
  return parsed.toString();
}

// ============================================================
// REST API Endpoints
// ============================================================

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, serverTime: Date.now() });
});

app.get('/api/check-embed', async (req, res) => {
  const rawUrl = String(req.query.url ?? '').trim();
  if (!rawUrl) {
    res.status(400).json({ error: 'Missing url query parameter' });
    return;
  }

  // Allow relative local demo paths immediately
  if (rawUrl.startsWith('/')) {
    const result: EmbedCheckResult = {
      url: rawUrl,
      reachable: true,
      likelyBlocked: false,
      reason: 'Local built-in activity — guaranteed embeddable.',
      xFrameOptions: null,
      cspFrameAncestors: null,
    };
    res.json(result);
    return;
  }

  let formattedUrl: string;
  try {
    formattedUrl = formatTargetUrl(rawUrl);
  } catch {
    res.status(400).json({ error: 'Invalid URL format' });
    return;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    let response = await fetch(formattedUrl, {
      method: 'HEAD',
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'User-Agent': 'FocusGuard-EmbedChecker/1.0' },
    });

    if (response.status === 405 || response.status === 403 || response.status === 501) {
      response = await fetch(formattedUrl, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: { 'User-Agent': 'FocusGuard-EmbedChecker/1.0' },
      });
    }

    const xFrameOptions = response.headers.get('x-frame-options');
    const csp = response.headers.get('content-security-policy');

    let cspFrameAncestors: string | null = null;
    if (csp) {
      const match = csp.match(/frame-ancestors\s+([^;]+)/i);
      if (match) {
        cspFrameAncestors = match[1].trim();
      }
    }

    let likelyBlocked = false;
    let reason = 'No frame-blocking headers detected. Verify the preview below.';

    if (xFrameOptions) {
      const upper = xFrameOptions.toUpperCase();
      if (upper.includes('DENY') || upper.includes('SAMEORIGIN')) {
        likelyBlocked = true;
        reason = `This site sends X-Frame-Options: ${xFrameOptions}, which blocks embedding in an iframe.`;
      }
    }

    if (cspFrameAncestors) {
      const lower = cspFrameAncestors.toLowerCase();
      if (lower.includes("'none'") || (lower.includes("'self'") && !lower.includes('*'))) {
        likelyBlocked = true;
        reason = `This site restricts embedding via CSP frame-ancestors: ${cspFrameAncestors}.`;
      }
    }

    const result: EmbedCheckResult = {
      url: formattedUrl,
      reachable: true,
      likelyBlocked,
      reason,
      xFrameOptions,
      cspFrameAncestors,
    };
    res.json(result);
  } catch {
    const result: EmbedCheckResult = {
      url: formattedUrl,
      reachable: false,
      likelyBlocked: false,
      reason: 'Could not inspect response headers automatically — verify using the live preview frame below.',
      xFrameOptions: null,
      cspFrameAncestors: null,
    };
    res.json(result);
  } finally {
    clearTimeout(timeout);
  }
});

app.post('/api/sessions', (req, res) => {
  try {
    const { targetUrl, durationMinutes, gracePeriodSeconds, requireFullscreen, title } = req.body ?? {};
    const formattedUrl = formatTargetUrl(String(targetUrl ?? ''));
    const parsedDuration = Math.max(1, Math.min(240, Math.round(Number(durationMinutes) || 30)));
    const parsedGrace = Math.max(0, Math.min(30, Math.round(Number(gracePeriodSeconds ?? 3))));

    let resolvedTitle = String(title ?? '').trim();
    if (!resolvedTitle) {
      if (formattedUrl.startsWith('/')) {
        resolvedTitle = 'Demo Classroom Activity';
      } else {
        resolvedTitle = new URL(formattedUrl).hostname.replace(/^www\./, '');
      }
    }

    const session = createSession({
      title: resolvedTitle,
      targetUrl: formattedUrl,
      durationMinutes: parsedDuration,
      gracePeriodSeconds: parsedGrace,
      requireFullscreen: Boolean(requireFullscreen),
    });

    res.status(201).json({ session, serverTime: Date.now() });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid session data' });
  }
});

app.get('/api/sessions/:code', (req, res) => {
  const found = getSessionByCode(req.params.code);
  if (!found) {
    res.status(404).json({ error: 'Session not found. Check the 6-character code and try again.' });
    return;
  }
  const session = checkSessionExpiry(found);
  res.json(buildSnapshot(session));
});

app.post('/api/sessions/:code/start', (req, res) => {
  const found = getSessionByCode(req.params.code);
  if (!found) {
    res.status(404).json({ error: 'Session not found' });
    return;
  }
  if (found.status !== 'waiting') {
    res.json({ session: checkSessionExpiry(found), serverTime: Date.now() });
    return;
  }

  const now = Date.now();
  const endsAt = now + found.durationMinutes * 60 * 1000;
  const updated = updateSessionState(found.id, {
    status: 'active',
    startedAt: now,
    endsAt,
  })!;

  broadcastToSession(found.id, {
    type: 'session_updated',
    payload: { session: updated, serverTime: now },
  });

  res.json({ session: updated, serverTime: now });
});

app.post('/api/sessions/:code/extend', (req, res) => {
  const found = getSessionByCode(req.params.code);
  if (!found) {
    res.status(404).json({ error: 'Session not found' });
    return;
  }
  const session = checkSessionExpiry(found);
  if (session.status !== 'active' || !session.endsAt) {
    res.status(400).json({ error: 'Can only extend an active session' });
    return;
  }

  const extraMinutes = Math.max(1, Math.min(60, Number(req.body?.minutes ?? 5)));
  const now = Date.now();
  const nextEndsAt = Math.max(now, session.endsAt) + extraMinutes * 60 * 1000;
  const updated = updateSessionState(session.id, { endsAt: nextEndsAt })!;

  broadcastToSession(session.id, {
    type: 'session_updated',
    payload: { session: updated, serverTime: now },
  });

  res.json({ session: updated, serverTime: now });
});

app.post('/api/sessions/:code/end', (req, res) => {
  const found = getSessionByCode(req.params.code);
  if (!found) {
    res.status(404).json({ error: 'Session not found' });
    return;
  }
  const updated = endSessionNow(found.id)!;
  res.json({ session: updated, serverTime: Date.now() });
});

app.post('/api/sessions/:code/join', (req, res) => {
  const found = getSessionByCode(req.params.code);
  if (!found) {
    res.status(404).json({ error: 'Session not found. Double-check the 6-character join code.' });
    return;
  }

  const session = checkSessionExpiry(found);
  const rawName = String(req.body?.name ?? '').trim();
  const existingStudentId = req.body?.existingStudentId ? String(req.body.existingStudentId) : null;

  // Attempt seamless reconnect on page refresh via sessionStorage studentId
  if (existingStudentId) {
    const existing = getStudentById(existingStudentId);
    if (existing && existing.sessionId === session.id) {
      const pendingTimer = disconnectTimers.get(existing.id);
      if (pendingTimer) {
        clearTimeout(pendingTimer);
        disconnectTimers.delete(existing.id);
      }

      const now = Date.now();
      const restored =
        session.status !== 'ended' && existing.status === 'disconnected'
          ? updateStudent(existing.id, { status: 'active', lastSeenAt: now })!
          : updateStudent(existing.id, { lastSeenAt: now })!;

      broadcastToSession(session.id, {
        type: 'student_updated',
        payload: { student: enrichStudent(restored), serverTime: now },
      });

      res.json({ session, student: enrichStudent(restored), serverTime: now });
      return;
    }
  }

  if (session.status === 'ended') {
    res.status(410).json({ error: 'This session has already ended.', session });
    return;
  }

  if (!rawName || rawName.length < 1 || rawName.length > 60) {
    res.status(400).json({ error: 'Please enter your name (1–60 characters).' });
    return;
  }

  const student = createStudent(session.id, rawName);
  const now = Date.now();

  broadcastToSession(session.id, {
    type: 'student_updated',
    payload: { student: enrichStudent(student), serverTime: now },
  });

  res.status(201).json({ session, student: enrichStudent(student), serverTime: now });
});

app.post('/api/sessions/:code/beacon-disconnect', (req, res) => {
  try {
    const found = getSessionByCode(req.params.code);
    if (!found) {
      res.status(204).end();
      return;
    }
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const studentId = body?.studentId ? String(body.studentId) : null;
    if (studentId) {
      // Short delay in case this was a page refresh rather than tab close
      scheduleStudentDisconnect(found.id, studentId, 3500);
    }
  } catch {
    // ignore malformed beacon
  }
  res.status(204).end();
});

// Serve built frontend in production if dist/ exists
const distDir = path.resolve(process.cwd(), 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir, { dotfiles: 'allow' }));
  app.get('/{*splat}', (_req, res) => {
    res.sendFile('index.html', { root: distDir });
  });
}

// ============================================================
// HTTP + WebSocket Server
// ============================================================

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws) => {
  ws.on('message', (raw) => {
    let msg: ClientWsMessage;
    try {
      msg = JSON.parse(raw.toString()) as ClientWsMessage;
    } catch {
      return;
    }

    if (msg.type === 'subscribe_teacher') {
      const found = getSessionByCode(normalizeCode(msg.code));
      if (!found) {
        sendJson(ws, { type: 'error', payload: { message: 'Session not found' } });
        return;
      }
      const session = checkSessionExpiry(found);
      const meta: ClientSocketMeta = { ws, role: 'teacher', sessionId: session.id };
      socketMeta.set(ws, meta);
      if (!sessionClients.has(session.id)) sessionClients.set(session.id, new Set());
      sessionClients.get(session.id)!.add(meta);

      sendJson(ws, { type: 'snapshot', payload: buildSnapshot(session) });
      return;
    }

    if (msg.type === 'subscribe_student') {
      const found = getSessionByCode(normalizeCode(msg.code));
      if (!found) {
        sendJson(ws, { type: 'error', payload: { message: 'Session not found' } });
        return;
      }
      const session = checkSessionExpiry(found);
      const student = getStudentById(msg.studentId);
      if (!student || student.sessionId !== session.id) {
        sendJson(ws, { type: 'error', payload: { message: 'Student entry not found for this session' } });
        return;
      }

      const meta: ClientSocketMeta = { ws, role: 'student', sessionId: session.id, studentId: student.id };
      socketMeta.set(ws, meta);
      if (!sessionClients.has(session.id)) sessionClients.set(session.id, new Set());
      sessionClients.get(session.id)!.add(meta);

      if (!studentSockets.has(student.id)) studentSockets.set(student.id, new Set());
      studentSockets.get(student.id)!.add(ws);

      const pendingTimer = disconnectTimers.get(student.id);
      if (pendingTimer) {
        clearTimeout(pendingTimer);
        disconnectTimers.delete(student.id);
      }

      const now = Date.now();
      if (student.status === 'disconnected' && session.status !== 'ended') {
        const restored = updateStudent(student.id, { status: 'active', lastSeenAt: now })!;
        broadcastToSession(session.id, {
          type: 'student_updated',
          payload: { student: enrichStudent(restored), serverTime: now },
        });
      } else {
        updateStudent(student.id, { lastSeenAt: now });
      }

      sendJson(ws, { type: 'snapshot', payload: buildSnapshot(session) });
      return;
    }

    const meta = socketMeta.get(ws);
    if (!meta) return;

    if (msg.type === 'heartbeat' && meta.studentId) {
      const now = Date.now();
      updateStudent(meta.studentId, { lastSeenAt: now });
      sendJson(ws, { type: 'pong', payload: { serverTime: now } });
      return;
    }

    if (msg.type === 'away_start' && meta.studentId) {
      handleAwayStart(meta.sessionId, meta.studentId);
      return;
    }

    if (msg.type === 'away_end' && meta.studentId) {
      handleAwayEnd(meta.sessionId, meta.studentId);
      return;
    }

    if (msg.type === 'fullscreen_exit' && meta.studentId) {
      handleFullscreenExit(meta.sessionId, meta.studentId);
      return;
    }

    if (msg.type === 'disconnect_explicit' && meta.studentId) {
      scheduleStudentDisconnect(meta.sessionId, meta.studentId, 2500);
    }
  });

  ws.on('close', () => {
    const meta = socketMeta.get(ws);
    if (!meta) return;
    socketMeta.delete(ws);

    const clients = sessionClients.get(meta.sessionId);
    if (clients) {
      clients.delete(meta);
      if (clients.size === 0) sessionClients.delete(meta.sessionId);
    }

    if (meta.role === 'student' && meta.studentId) {
      const sockets = studentSockets.get(meta.studentId);
      if (sockets) {
        sockets.delete(ws);
        if (sockets.size === 0) {
          studentSockets.delete(meta.studentId);
          scheduleStudentDisconnect(meta.sessionId, meta.studentId, 4000);
        }
      }
    }
  });
});

// Auto-end expired active sessions every second
setInterval(() => {
  const active = getActiveSessions();
  const now = Date.now();
  for (const session of active) {
    if (session.endsAt && now >= session.endsAt) {
      endSessionNow(session.id);
    }
  }
}, 1000);

// Heartbeat timeout sweep every 5s (catches dropped network connections without clean WS close)
setInterval(() => {
  const active = getActiveSessions();
  const now = Date.now();
  for (const session of active) {
    const students = getStudentsBySession(session.id);
    for (const student of students) {
      if (student.status !== 'disconnected') {
        const hasLiveSocket = (studentSockets.get(student.id)?.size ?? 0) > 0;
        const staleMs = now - student.lastSeenAt;
        if (!hasLiveSocket && staleMs > 12000 && !disconnectTimers.has(student.id)) {
          markStudentDisconnected(session.id, student.id);
        }
      }
    }
  }
}, 5000);

server.listen(PORT, () => {
  console.log(`FocusGuard realtime server listening on http://localhost:${PORT}`);
});
