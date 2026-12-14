import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ClientWsMessage,
  FocusEvent,
  ServerWsMessage,
  Session,
  Student,
  TeacherAlert,
} from '../../shared/types';

interface UseSessionSocketOptions {
  code: string;
  role: 'teacher' | 'student';
  studentId?: string | null;
  enabled?: boolean;
  onAlert?: (alert: TeacherAlert) => void;
}

export interface UseSessionSocketResult {
  session: Session | null;
  students: Student[];
  events: FocusEvent[];
  connected: boolean;
  error: string | null;
  clockOffsetMs: number; // serverTime - Date.now()
  sendMessage: (msg: ClientWsMessage) => void;
  applySessionUpdate: (session: Session, serverTime?: number) => void;
}

export function useSessionSocket({
  code,
  role,
  studentId,
  enabled = true,
  onAlert,
}: UseSessionSocketOptions): UseSessionSocketResult {
  const [session, setSession] = useState<Session | null>(null);
  const [students, setStudents] = useState<Student[]>([]);
  const [events, setEvents] = useState<FocusEvent[]>([]);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const onAlertRef = useRef(onAlert);
  onAlertRef.current = onAlert;

  const updateClockOffset = useCallback((serverTime?: number) => {
    if (typeof serverTime === 'number') {
      setClockOffsetMs(serverTime - Date.now());
    }
  }, []);

  const applySessionUpdate = useCallback(
    (nextSession: Session, serverTime?: number) => {
      setSession(nextSession);
      updateClockOffset(serverTime);
    },
    [updateClockOffset]
  );

  const sendMessage = useCallback((msg: ClientWsMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }, []);

  useEffect(() => {
    setSession(null);
    setStudents([]);
    setEvents([]);
    setError(null);
    setConnected(false);

    if (!enabled || !code) return;
    if (role === 'student' && !studentId) return;

    let cancelled = false;
    let reconnectTimer: number | null = null;
    let attempt = 0;

    const connect = () => {
      if (cancelled) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (cancelled) {
          ws.close();
          return;
        }
        attempt = 0;
        setConnected(true);
        setError(null);

        if (role === 'teacher') {
          ws.send(JSON.stringify({ type: 'subscribe_teacher', code } satisfies ClientWsMessage));
        } else if (studentId) {
          ws.send(
            JSON.stringify({ type: 'subscribe_student', code, studentId } satisfies ClientWsMessage)
          );
        }
      };

      ws.onmessage = (ev) => {
        let msg: ServerWsMessage;
        try {
          msg = JSON.parse(String(ev.data)) as ServerWsMessage;
        } catch {
          return;
        }

        switch (msg.type) {
          case 'snapshot': {
            setSession(msg.payload.session);
            setStudents(msg.payload.students);
            setEvents(msg.payload.events);
            updateClockOffset(msg.payload.serverTime);
            setError(null);
            break;
          }
          case 'session_updated': {
            setSession(msg.payload.session);
            updateClockOffset(msg.payload.serverTime);
            break;
          }
          case 'student_updated': {
            const updated = msg.payload.student;
            setStudents((prev) => {
              const idx = prev.findIndex((s) => s.id === updated.id);
              if (idx === -1) return [...prev, updated];
              const copy = prev.slice();
              copy[idx] = updated;
              return copy;
            });
            updateClockOffset(msg.payload.serverTime);
            break;
          }
          case 'event_created': {
            const incoming = msg.payload.event;
            setEvents((prev) => {
              const idx = prev.findIndex((e) => e.id === incoming.id);
              if (idx !== -1) {
                const copy = prev.slice();
                copy[idx] = incoming;
                return copy;
              }
              return [incoming, ...prev].slice(0, 1000);
            });
            updateClockOffset(msg.payload.serverTime);
            break;
          }
          case 'alert': {
            onAlertRef.current?.(msg.payload);
            break;
          }
          case 'pong': {
            updateClockOffset(msg.payload.serverTime);
            break;
          }
          case 'error': {
            setError(msg.payload.message);
            break;
          }
        }
      };

      ws.onclose = () => {
        setConnected(false);
        if (cancelled) return;
        attempt += 1;
        const delay = Math.min(5000, 600 * Math.pow(1.5, Math.min(attempt, 6)));
        reconnectTimer = window.setTimeout(connect, delay);
      };

      ws.onerror = () => {
        // onclose will trigger reconnect
      };
    };

    connect();

    return () => {
      cancelled = true;
      if (reconnectTimer !== null) clearTimeout(reconnectTimer);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [code, role, studentId, enabled, updateClockOffset]);

  return {
    session,
    students,
    events,
    connected,
    error,
    clockOffsetMs,
    sendMessage,
    applySessionUpdate,
  };
}
