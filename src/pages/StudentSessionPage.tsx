import { useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Clock,
  Lock,
  Maximize2,
  Minimize2,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import { getFullscreenElement, safeExitFullscreen, useFocusMonitor } from '../hooks/useFocusMonitor';
import { useSessionSocket } from '../hooks/useSessionSocket';
import {
  formatCodeInput,
  getSessionApi,
  getStoredStudentIdentity,
  joinSessionApi,
  saveStoredStudentIdentity,
} from '../lib/api';
import { formatCountdown } from '../lib/format';
import type { Session } from '../../shared/types';

export function StudentSessionPage() {
  const { code: rawCode = '' } = useParams<{ code: string }>();
  const code = formatCodeInput(rawCode);

  const [identity, setIdentity] = useState<{ studentId: string; name: string } | null>(() =>
    getStoredStudentIdentity(code)
  );
  const [bootstrapping, setBootstrapping] = useState(true);
  const [initialSession, setInitialSession] = useState<Session | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Direct-link join form state (when student arrives via shared link without name yet)
  const [nameInput, setNameInput] = useState('');
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);

  const [nowTick, setNowTick] = useState(() => Date.now());

  // Reconnect persisted student identity on mount / refresh OR inspect session for name prompt
  useEffect(() => {
    let active = true;
    setBootstrapping(true);
    setLoadError(null);
    setInitialSession(null);

    const stored = getStoredStudentIdentity(code);
    setIdentity(stored);

    const init = async () => {
      try {
        if (stored) {
          const res = await joinSessionApi(code, {
            name: stored.name,
            existingStudentId: stored.studentId,
          });
          if (!active) return;
          setIdentity({ studentId: res.student.id, name: res.student.name });
          saveStoredStudentIdentity(res.session.code, {
            studentId: res.student.id,
            name: res.student.name,
          });
          setInitialSession(res.session);
        } else {
          const snap = await getSessionApi(code);
          if (!active) return;
          setInitialSession(snap.session);
        }
      } catch (err) {
        if (!active) return;
        const typedErr = err as Error & { status?: number; session?: Session };
        if (typedErr.status === 410 && typedErr.session) {
          setInitialSession(typedErr.session);
        } else {
          setLoadError(typedErr.message || 'Session not found.');
        }
      } finally {
        if (active) setBootstrapping(false);
      }
    };

    init();
    return () => {
      active = false;
    };
  }, [code]);

  const { session: liveSession, connected, clockOffsetMs, sendMessage } = useSessionSocket({
    code,
    role: 'student',
    studentId: identity?.studentId,
    enabled: Boolean(identity?.studentId),
  });

  const session = liveSession ?? initialSession;

  // Countdown tick (250ms resolution so Time's Up unmounts iframe the instant timer hits 00:00)
  useEffect(() => {
    if (session?.status !== 'active') return;
    const id = window.setInterval(() => setNowTick(Date.now()), 250);
    return () => clearInterval(id);
  }, [session?.status]);

  const serverNow = nowTick + clockOffsetMs;
  const remainingMs =
    session?.status === 'active' && session.endsAt ? Math.max(0, session.endsAt - serverNow) : 0;

  const isTimeUp =
    session?.status === 'ended' || (session?.status === 'active' && session.endsAt !== null && remainingMs <= 0);

  const effectiveStatus = isTimeUp ? 'ended' : session?.status ?? null;

  const { isAway, isFullscreen, fullscreenError, notice, dismissNotice, enterFullscreen, exitFullscreen } =
    useFocusMonitor({
      code: session?.code ?? code,
      studentId: identity?.studentId ?? null,
      sessionStatus: effectiveStatus,
      gracePeriodSeconds: session?.gracePeriodSeconds ?? 3,
      requireFullscreen: Boolean(session?.requireFullscreen),
      connected,
      sendMessage,
    });

  const actuallyFullscreen = isFullscreen && Boolean(getFullscreenElement());
  const needsFullscreenPrompt = Boolean(session?.requireFullscreen && !actuallyFullscreen);

  const handleDirectJoin = async (e: FormEvent) => {
    e.preventDefault();
    setJoinError(null);
    if (!nameInput.trim()) {
      setJoinError('Please enter your name to join.');
      return;
    }

    setJoining(true);
    try {
      const res = await joinSessionApi(code, { name: nameInput.trim() });
      const nextId = { studentId: res.student.id, name: res.student.name };
      saveStoredStudentIdentity(res.session.code, nextId);
      setIdentity(nextId);
      setInitialSession(res.session);
    } catch (err) {
      setJoinError(err instanceof Error ? err.message : 'Unable to join session');
    } finally {
      setJoining(false);
    }
  };

  // Loading state
  if (bootstrapping) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-slate-950 p-4 text-slate-100">
        <div className="text-center">
          <div className="mx-auto h-10 w-10 animate-spin rounded-full border-4 border-indigo-500/30 border-t-indigo-400" />
          <p className="mt-4 text-sm font-semibold text-slate-300">Connecting to session {code}...</p>
        </div>
      </div>
    );
  }

  // Invalid session code
  if (loadError || !session) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-slate-950 p-4 text-slate-100">
        <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-8 text-center shadow-xl">
          <AlertTriangle className="mx-auto h-10 w-10 text-amber-400" aria-hidden="true" />
          <h1 className="mt-4 text-xl font-bold text-white">Session Not Found</h1>
          <p className="mt-2 text-sm text-slate-400">
            {loadError || `We couldn't find a session with code ${code}.`}
          </p>
          <Link
            to="/"
            className="mt-6 inline-flex items-center gap-1.5 rounded-xl bg-indigo-500 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-400"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Return to Join Page
          </Link>
        </div>
      </div>
    );
  }

  // Locked Time's Up Screen — iframe is completely unmounted from the DOM
  if (isTimeUp) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-slate-950 p-4 text-white">
        <div className="w-full max-w-md rounded-3xl border border-slate-800 bg-slate-900 p-8 text-center shadow-2xl">
          <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-rose-500/15 text-rose-400 ring-1 ring-rose-500/30">
            <Lock className="h-8 w-8" aria-hidden="true" />
          </span>
          <h1 className="mt-5 text-2xl font-extrabold tracking-tight">Time&apos;s Up!</h1>
          <p className="mt-2 text-base font-medium text-slate-300">This session has ended.</p>
          <p className="mt-3 text-xs text-slate-400">
            Session <span className="font-mono font-bold text-slate-200">{session.code}</span> is now locked and the
            activity window has been closed.
          </p>
          <Link
            to="/"
            onClick={() => {
              safeExitFullscreen();
            }}
            className="mt-7 inline-flex items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-sm font-bold text-slate-900 transition hover:bg-slate-100"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to Home
          </Link>
        </div>
      </div>
    );
  }

  // Direct-link student name gate (visited /session/CODE without entering name yet)
  if (!identity) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-gradient-to-b from-slate-950 to-indigo-950/40 p-4 text-slate-100">
        <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-7 shadow-xl">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
              <UserCheck className="h-6 w-6" aria-hidden="true" />
            </span>
            <div>
              <span className="font-mono text-xs font-bold uppercase tracking-widest text-indigo-300">
                Session {session.code}
              </span>
              <h1 className="text-lg font-extrabold text-white">{session.title || 'Join Classroom Session'}</h1>
            </div>
          </div>

          <form onSubmit={handleDirectJoin} className="mt-6 space-y-4">
            <div>
              <label htmlFor="direct-student-name" className="block text-sm font-semibold text-slate-200">
                Your Name
              </label>
              <p id="direct-name-hint" className="mt-0.5 text-xs text-slate-400">
                Enter your full name to appear on your teacher&apos;s live roster.
              </p>
              <input
                id="direct-student-name"
                type="text"
                required
                maxLength={60}
                autoFocus
                placeholder="Maya Patel"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                aria-describedby="direct-name-hint"
                className="fg-input mt-1.5 block w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-base text-white placeholder:text-slate-500 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
              />
            </div>

            {joinError ? (
              <div role="alert" className="rounded-xl border border-rose-500/40 bg-rose-950/60 px-3.5 py-2.5 text-xs font-semibold text-rose-200">
                {joinError}
              </div>
            ) : null}

            <button
              type="submit"
              disabled={joining}
              className="w-full rounded-xl bg-emerald-500 px-5 py-3 text-sm font-bold text-slate-950 shadow-sm transition hover:bg-emerald-400 disabled:opacity-60"
            >
              {joining ? 'Joining...' : 'Enter Session'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  // Waiting Room (Teacher hasn't clicked Start Timer yet)
  if (session.status === 'waiting') {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center bg-gradient-to-b from-slate-950 to-indigo-950/40 p-4 text-slate-100">
        <div className="w-full max-w-lg rounded-3xl border border-slate-800 bg-slate-900 p-8 text-center shadow-2xl">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-indigo-500/20 text-indigo-300 ring-1 ring-indigo-500/30">
            <Clock className="h-7 w-7 animate-pulse" aria-hidden="true" />
          </div>

          <span className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-bold text-emerald-300 ring-1 ring-emerald-500/30">
            <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" aria-hidden="true" />
            Joined as {identity.name}
          </span>

          <h1 className="mt-4 text-2xl font-extrabold tracking-tight text-white">
            Waiting for teacher to start...
          </h1>
          <p className="mt-2 text-sm text-slate-400">
            Stay on this page. As soon as your teacher starts the timer, your activity will open automatically.
          </p>

          <div className="mt-6 grid grid-cols-2 gap-3 rounded-2xl border border-slate-800 bg-slate-950/70 p-4 text-left text-xs">
            <div>
              <span className="font-semibold text-slate-400">Session Code</span>
              <p className="mt-0.5 font-mono text-sm font-bold text-white">{session.code}</p>
            </div>
            <div>
              <span className="font-semibold text-slate-400">Duration</span>
              <p className="mt-0.5 font-mono text-sm font-bold text-white">{session.durationMinutes} min</p>
            </div>
            <div className="col-span-2">
              <span className="font-semibold text-slate-400">Activity</span>
              <p className="mt-0.5 truncate font-semibold text-slate-200">{session.title || session.targetUrl}</p>
            </div>
          </div>

          <div className="mt-5 rounded-xl border border-indigo-500/30 bg-indigo-950/40 px-4 py-3 text-left text-xs text-indigo-200">
            <p className="font-semibold text-indigo-100">Focus Monitoring Guidelines</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-indigo-200/90">
              <li>
                Switching tabs or minimizing for more than <strong>{session.gracePeriodSeconds}s</strong> notifies your
                teacher.
              </li>
              {session.requireFullscreen ? (
                <li>
                  <strong>Fullscreen mode is required</strong> once the session begins.
                </li>
              ) : null}
            </ul>
          </div>
        </div>
      </div>
    );
  }

  // Active Monitored Workspace (Compact 48px Top Bar + Full-Height Iframe)
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-slate-900">
      {/* Slim Top Bar (~48px tall) */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-slate-800 bg-slate-950 px-3 text-white sm:px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white">
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
          </span>
          <span className="truncate text-sm font-bold text-white">{session.title || session.targetUrl}</span>
          <span className="hidden shrink-0 whitespace-nowrap rounded-md bg-slate-800 px-2 py-0.5 font-mono text-xs font-bold tracking-wider text-slate-300 sm:inline-block">
            {session.code}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2.5 sm:gap-3">
          {/* Monitoring Active Indicator */}
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
              !connected
                ? 'bg-amber-500/20 text-amber-300'
                : isAway
                ? 'bg-amber-500/20 text-amber-300'
                : 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                !connected || isAway ? 'bg-amber-400' : 'bg-emerald-400 animate-pulse'
              }`}
              aria-hidden="true"
            />
            <span className="whitespace-nowrap">{!connected ? 'Reconnecting...' : 'Monitoring Active'}</span>
          </span>

          {/* Synchronized Countdown Timer */}
          <div
            aria-label="Time remaining"
            className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-mono text-sm font-extrabold tabular-nums ${
              remainingMs <= 30_000
                ? 'bg-rose-600 text-white'
                : remainingMs <= 120_000
                ? 'bg-amber-500 text-slate-950'
                : 'bg-slate-800 text-white'
            }`}
          >
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            {formatCountdown(remainingMs)}
          </div>

          {/* Fullscreen Button */}
          <button
            type="button"
            onClick={() => (actuallyFullscreen ? exitFullscreen() : enterFullscreen())}
            aria-label={actuallyFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1 text-xs font-semibold text-slate-200 transition hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400"
          >
            {actuallyFullscreen ? (
              <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span className="hidden sm:inline">{actuallyFullscreen ? 'Exit' : 'Fullscreen'}</span>
          </button>
        </div>
      </header>

      {/* Non-Destructive Violation Warning Banner */}
      {notice ? (
        <div
          role="alert"
          className="flex shrink-0 items-center justify-between gap-3 border-b border-amber-500/40 bg-amber-950/95 px-4 py-2.5 text-sm font-semibold text-amber-100"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
            <span>{notice.message}</span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {notice.kind === 'fullscreen_exit' && !actuallyFullscreen ? (
              <button
                type="button"
                onClick={enterFullscreen}
                className="rounded-lg bg-amber-500 px-3 py-1 text-xs font-bold text-slate-950 hover:bg-amber-400"
              >
                Return to Fullscreen
              </button>
            ) : null}
            <button
              type="button"
              onClick={dismissNotice}
              aria-label="Dismiss warning banner"
              className="rounded-lg p-1 text-amber-300 hover:bg-amber-500/20"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      ) : null}

      {/* Main Content Area: Full-Height Embedded Website */}
      <main className="relative flex-1 bg-white">
        {/* Fullscreen Requirement Prompt Overlay */}
        {needsFullscreenPrompt ? (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="fullscreen-required-heading"
            className="absolute inset-0 z-50 flex items-center justify-center bg-slate-950/90 p-4 backdrop-blur-xs"
          >
            <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-6 text-center text-white shadow-2xl">
              <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-600/20 text-indigo-400 ring-1 ring-indigo-500/40">
                <Maximize2 className="h-6 w-6" aria-hidden="true" />
              </span>
              <h2 id="fullscreen-required-heading" className="mt-4 text-lg font-extrabold">
                Fullscreen Mode Required
              </h2>
              <p className="mt-1.5 text-sm text-slate-300">
                Your teacher enabled fullscreen monitoring for this session. Click below to enter fullscreen and continue
                your activity.
              </p>
              {fullscreenError ? (
                <p role="alert" className="mt-3 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs text-amber-200">
                  {fullscreenError}
                </p>
              ) : null}
              <button
                type="button"
                onClick={enterFullscreen}
                className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-indigo-500"
              >
                <Maximize2 className="h-4 w-4" aria-hidden="true" />
                Enter Fullscreen to Continue
              </button>
            </div>
          </div>
        ) : null}

        <iframe
          src={session.targetUrl}
          title={session.title || 'Monitored classroom activity'}
          className={`h-full w-full border-0 bg-white ${needsFullscreenPrompt ? 'pointer-events-none select-none' : ''}`}
          allow="fullscreen"
        />
      </main>
    </div>
  );
}
