export type SessionStatus = 'waiting' | 'active' | 'ended';
export type StudentStatus = 'active' | 'away' | 'disconnected';
export type EventType = 'tab_out' | 'tab_return' | 'fullscreen_exit' | 'disconnected';

export interface Session {
  id: string;
  code: string; // e.g. "K7M-92P"
  title: string;
  targetUrl: string;
  durationMinutes: number;
  gracePeriodSeconds: number;
  requireFullscreen: boolean;
  status: SessionStatus;
  startedAt: number | null; // epoch ms
  endsAt: number | null; // epoch ms
  createdAt: number; // epoch ms
}

export interface Student {
  id: string;
  sessionId: string;
  name: string;
  status: StudentStatus;
  tabOutCount: number;
  fullscreenExitCount: number;
  totalAwaySeconds: number;
  lastAwayAt: number | null; // epoch ms (non-null while currently away)
  joinedAt: number; // epoch ms
  lastSeenAt: number; // epoch ms
  inGracePeriod?: boolean;
}

export interface FocusEvent {
  id: string;
  sessionId: string;
  studentId: string;
  type: EventType;
  durationSeconds: number | null;
  timestamp: number; // epoch ms
}

export interface TeacherAlert {
  id: string;
  sessionId: string;
  studentId: string;
  studentName: string;
  type: 'tab_out' | 'fullscreen_exit' | 'disconnected';
  timestamp: number;
  message: string;
}

export interface SessionSnapshot {
  session: Session;
  students: Student[];
  events: FocusEvent[];
  serverTime: number;
}

export interface EmbedCheckResult {
  url: string;
  reachable: boolean;
  likelyBlocked: boolean;
  reason: string;
  xFrameOptions: string | null;
  cspFrameAncestors: string | null;
}

export type ServerWsMessage =
  | { type: 'snapshot'; payload: SessionSnapshot }
  | { type: 'session_updated'; payload: { session: Session; serverTime: number } }
  | { type: 'student_updated'; payload: { student: Student; serverTime: number } }
  | { type: 'event_created'; payload: { event: FocusEvent; serverTime: number } }
  | { type: 'alert'; payload: TeacherAlert }
  | { type: 'pong'; payload: { serverTime: number } }
  | { type: 'error'; payload: { message: string } };

export type ClientWsMessage =
  | { type: 'subscribe_teacher'; code: string }
  | { type: 'subscribe_student'; code: string; studentId: string }
  | { type: 'heartbeat'; studentId: string }
  | { type: 'away_start'; studentId: string; timestamp: number; reason: 'visibility' | 'blur' }
  | { type: 'away_end'; studentId: string; timestamp: number }
  | { type: 'fullscreen_exit'; studentId: string; timestamp: number }
  | { type: 'disconnect_explicit'; studentId: string };
