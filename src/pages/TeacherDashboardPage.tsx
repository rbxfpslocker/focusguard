import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Link2,
  Maximize2,
  Play,
  Plus,
  Radio,
  ShieldAlert,
  Square,
  Users,
  Volume2,
  VolumeX,
  WifiOff,
} from 'lucide-react';
import { Navbar } from '../components/Navbar';
import { ToastStack } from '../components/ToastStack';
import { useSessionSocket } from '../hooks/useSessionSocket';
import {
  endSessionApi,
  extendSessionApi,
  formatCodeInput,
  saveTeacherSessionToHistory,
  startSessionApi,
} from '../lib/api';
import { describeEvent, exportSessionCsv } from '../lib/csv';
import { formatClockTime, formatCountdown, formatDuration } from '../lib/format';
import { playAlertChime, unlockAudioChime } from '../lib/sound';
import type { Student, TeacherAlert } from '../../shared/types';

type RosterFilter = 'all' | 'attention' | 'active' | 'disconnected';

function getDisplayStatus(student: Student): 'active' | 'away' | 'flagged' | 'disconnected' {
  if (student.status === 'disconnected') return 'disconnected';
  if (student.status === 'away') return 'away';
  if (student.tabOutCount > 0 || student.fullscreenExitCount > 0) return 'flagged';
  return 'active';
}

const STATUS_PRIORITY: Record<'active' | 'away' | 'flagged' | 'disconnected', number> = {
  away: 0,
  flagged: 1,
  disconnected: 2,
  active: 3,
};

export function TeacherDashboardPage() {
  const { code: rawCode = '' } = useParams<{ code: string }>();
  const code = formatCodeInput(rawCode);

  const [audioEnabled, setAudioEnabled] = useState(true);
  const audioEnabledRef = useRef(audioEnabled);
  audioEnabledRef.current = audioEnabled;

  const [toasts, setToasts] = useState<TeacherAlert[]>([]);
  const [recentAlertStudentIds, setRecentAlertStudentIds] = useState<Record<string, number>>({});
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<RosterFilter>('all');

  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [actionBusy, setActionBusy] = useState<'start' | 'extend' | 'end' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  const endDialogRef = useRef<HTMLDialogElement | null>(null);

  const handleIncomingAlert = useCallback((alert: TeacherAlert) => {
    setToasts((prev) => [alert, ...prev].slice(0, 5));
    setRecentAlertStudentIds((prev) => ({ ...prev, [alert.studentId]: Date.now() }));
    if (audioEnabledRef.current) {
      playAlertChime(alert.type === 'fullscreen_exit' ? 'urgent' : 'warning');
    }
  }, []);

  const { session, students, events, connected, error, clockOffsetMs, applySessionUpdate } = useSessionSocket({
    code,
    role: 'teacher',
    onAlert: handleIncomingAlert,
  });

  // Save session into teacher's local history when loaded
  useEffect(() => {
    if (session) {
      saveTeacherSessionToHistory(session);
    }
  }, [session]);

  // 1-second ticker for synchronized countdown and live "Away" counters
  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 500);
    return () => clearInterval(id);
  }, []);

  // Clear flash highlights after 6 seconds
  useEffect(() => {
    const entries = Object.entries(recentAlertStudentIds);
    if (entries.length === 0) return;
    const timer = window.setTimeout(() => {
      const cutoff = Date.now() - 6000;
      setRecentAlertStudentIds((prev) => {
        const next: Record<string, number> = {};
        for (const [k, v] of Object.entries(prev)) {
          if (v > cutoff) next[k] = v;
        }
        return next;
      });
    }, 6200);
    return () => clearTimeout(timer);
  }, [recentAlertStudentIds]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const serverNow = nowTick + clockOffsetMs;
  const remainingMs =
    session?.status === 'active' && session.endsAt ? Math.max(0, session.endsAt - serverNow) : 0;

  const studentJoinUrl = `${window.location.origin}/session/${encodeURIComponent(session?.code || code)}`;

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(session?.code || code);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(studentJoinUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleToggleAudio = () => {
    const next = !audioEnabled;
    setAudioEnabled(next);
    if (next) {
      unlockAudioChime();
      playAlertChime('warning');
    }
  };

  const handleStart = async () => {
    unlockAudioChime();
    setActionError(null);
    setActionBusy('start');
    try {
      const res = await startSessionApi(code);
      applySessionUpdate(res.session, res.serverTime);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to start timer');
    } finally {
      setActionBusy(null);
    }
  };

  const handleExtend = async () => {
    setActionError(null);
    setActionBusy('extend');
    try {
      const res = await extendSessionApi(code, 5);
      applySessionUpdate(res.session, res.serverTime);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to extend timer');
    } finally {
      setActionBusy(null);
    }
  };

  const handleConfirmEnd = async () => {
    endDialogRef.current?.close();
    setActionError(null);
    setActionBusy('end');
    try {
      const res = await endSessionApi(code);
      applySessionUpdate(res.session, res.serverTime);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to end session');
    } finally {
      setActionBusy(null);
    }
  };

  const toggleExpand = (studentId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(studentId)) next.delete(studentId);
      else next.add(studentId);
      return next;
    });
  };

  const counts = useMemo(() => {
    let active = 0;
    let away = 0;
    let flagged = 0;
    let disconnected = 0;
    for (const st of students) {
      const ds = getDisplayStatus(st);
      if (ds === 'active') active++;
      else if (ds === 'away') away++;
      else if (ds === 'flagged') flagged++;
      else disconnected++;
    }
    return { total: students.length, active, away, flagged, disconnected };
  }, [students]);

  const filteredStudents = useMemo(() => {
    return students
      .filter((st) => {
        const ds = getDisplayStatus(st);
        if (filter === 'all') return true;
        if (filter === 'attention') return ds === 'away' || ds === 'flagged';
        if (filter === 'active') return ds === 'active';
        return ds === 'disconnected';
      })
      .sort((a, b) => {
        const pa = STATUS_PRIORITY[getDisplayStatus(a)];
        const pb = STATUS_PRIORITY[getDisplayStatus(b)];
        if (pa !== pb) return pa - pb;
        return b.tabOutCount - a.tabOutCount || a.joinedAt - b.joinedAt;
      });
  }, [students, filter]);

  const eventsByStudent = useMemo(() => {
    const map = new Map<string, typeof events>();
    for (const ev of events) {
      // Keep tab_out (which carries final duration), fullscreen_exit, disconnected
      if (ev.type === 'tab_return') continue;
      const list = map.get(ev.studentId) ?? [];
      list.push(ev);
      map.set(ev.studentId, list);
    }
    return map;
  }, [events]);

  if (error) {
    return (
      <div className="min-h-dvh bg-slate-50">
        <Navbar />
        <main className="mx-auto max-w-lg px-4 py-16 text-center">
          <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
            <AlertTriangle className="mx-auto h-10 w-10 text-amber-500" aria-hidden="true" />
            <h1 className="mt-4 text-xl font-bold text-slate-900">Session Not Found</h1>
            <p className="mt-2 text-sm text-slate-600">{error}</p>
            <div className="mt-6 flex justify-center gap-3">
              <Link
                to="/"
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                Home
              </Link>
              <Link
                to="/create"
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
              >
                Create New Session
              </Link>
            </div>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-slate-100/80 pb-16">
      <Navbar
        rightSlot={
          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
                connected ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' : 'bg-amber-50 text-amber-700 ring-1 ring-amber-200'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${connected ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'}`}
                aria-hidden="true"
              />
              {connected ? 'Live Sync' : 'Reconnecting...'}
            </span>
            <Link
              to="/"
              className="hidden items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 sm:inline-flex"
            >
              All Sessions
            </Link>
          </div>
        }
      />

      <main className="mx-auto max-w-6xl px-4 pt-6 sm:px-6">
        {/* Session Command Header Bar */}
        <section
          aria-label="Session controls and join code"
          className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
        >
          <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
            {/* Join Code + Target URL */}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Join Code</span>
                {session ? (
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold uppercase tracking-wide ${
                      session.status === 'active'
                        ? 'bg-emerald-100 text-emerald-800'
                        : session.status === 'waiting'
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-slate-200 text-slate-700'
                    }`}
                  >
                    <Radio className="h-3 w-3" aria-hidden="true" />
                    {session.status === 'active'
                      ? 'Monitoring Active'
                      : session.status === 'waiting'
                      ? 'Waiting Room'
                      : 'Session Ended'}
                  </span>
                ) : null}
              </div>

              <div className="mt-1.5 flex flex-wrap items-center gap-3">
                <span className="font-mono text-3xl font-extrabold tracking-widest text-slate-900 sm:text-4xl">
                  {session?.code ?? code}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCopyCode}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
                  >
                    {copiedCode ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                        Copied Code
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        Copy Code
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyLink}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
                  >
                    {copiedLink ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                        Link Copied!
                      </>
                    ) : (
                      <>
                        <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Copy Student Join Link
                      </>
                    )}
                  </button>
                </div>
              </div>

              {session ? (
                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-600">
                  <a
                    href={session.targetUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex max-w-md items-center gap-1 truncate font-medium text-indigo-700 hover:underline"
                  >
                    <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">{session.targetUrl}</span>
                  </a>
                  <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                    <Clock className="h-3 w-3 text-slate-500" aria-hidden="true" />
                    Grace: {session.gracePeriodSeconds}s
                  </span>
                  {session.requireFullscreen ? (
                    <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-2 py-0.5 font-semibold text-indigo-700">
                      <Maximize2 className="h-3 w-3" aria-hidden="true" />
                      Fullscreen Required
                    </span>
                  ) : null}
                </div>
              ) : null}
            </div>

            {/* Synchronized Countdown Timer & Session Actions */}
            <div className="flex flex-col items-start gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:items-center lg:border-t-0 lg:border-l lg:pt-0 lg:pl-6">
              <div className="min-w-[130px] rounded-xl bg-slate-900 px-4 py-2.5 text-center text-white">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  {session?.status === 'waiting'
                    ? 'Timer Ready'
                    : session?.status === 'ended'
                    ? 'Time Expired'
                    : 'Remaining'}
                </div>
                <div
                  className={`font-mono text-2xl font-extrabold tabular-nums sm:text-3xl ${
                    session?.status === 'active' && remainingMs <= 30_000
                      ? 'text-rose-400'
                      : session?.status === 'active' && remainingMs <= 120_000
                      ? 'text-amber-300'
                      : 'text-white'
                  }`}
                >
                  {session?.status === 'waiting'
                    ? formatCountdown(session.durationMinutes * 60_000)
                    : session?.status === 'active'
                    ? formatCountdown(remainingMs)
                    : '00:00'}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {session?.status === 'waiting' ? (
                  <button
                    type="button"
                    disabled={actionBusy !== null}
                    onClick={handleStart}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 disabled:opacity-60"
                  >
                    <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                    Start Timer
                  </button>
                ) : null}

                {session?.status === 'active' ? (
                  <button
                    type="button"
                    disabled={actionBusy !== null}
                    onClick={handleExtend}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-800 shadow-xs transition hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:opacity-60"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />5 Minutes
                  </button>
                ) : null}

                {session && session.status !== 'ended' ? (
                  <button
                    type="button"
                    disabled={actionBusy !== null}
                    onClick={() => endDialogRef.current?.showModal()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-rose-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 disabled:opacity-60"
                  >
                    <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                    End Session
                  </button>
                ) : null}
              </div>
            </div>
          </div>

          {actionError ? (
            <div role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-800">
              {actionError}
            </div>
          ) : null}

          {/* Alert Chime & CSV Export Utility Strip */}
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleToggleAudio}
                aria-pressed={audioEnabled}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                  audioEnabled
                    ? 'border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {audioEnabled ? (
                  <Volume2 className="h-4 w-4 text-indigo-600" aria-hidden="true" />
                ) : (
                  <VolumeX className="h-4 w-4 text-slate-400" aria-hidden="true" />
                )}
                Alert Chime: {audioEnabled ? 'On' : 'Muted'}
              </button>

              {session?.status === 'ended' ? (
                <span className="text-xs font-semibold text-slate-600">
                  Session finished — download the attendance & focus report below.
                </span>
              ) : null}
            </div>

            <button
              type="button"
              disabled={!session}
              onClick={() => session && exportSessionCsv(session, students, events)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-bold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:opacity-50 ${
                session?.status === 'ended'
                  ? 'bg-indigo-600 text-white shadow-sm hover:bg-indigo-700'
                  : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Export CSV Report
            </button>
          </div>
        </section>

        {/* High-Contrast Scannable KPI Summary Cards */}
        <section aria-label="Classroom status summary" className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-5">
          <button
            type="button"
            onClick={() => setFilter('all')}
            aria-pressed={filter === 'all'}
            className={`rounded-2xl border p-4 text-left transition ${
              filter === 'all'
                ? 'border-indigo-500 bg-white ring-2 ring-indigo-500/20'
                : 'border-slate-200 bg-white hover:border-slate-300'
            }`}
          >
            <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
              <span>Joined</span>
              <Users className="h-4 w-4 text-slate-400" aria-hidden="true" />
            </div>
            <div className="mt-1 font-mono text-2xl font-extrabold tabular-nums text-slate-900">{counts.total}</div>
          </button>

          <button
            type="button"
            onClick={() => setFilter('active')}
            aria-pressed={filter === 'active'}
            className={`rounded-2xl border p-4 text-left transition ${
              filter === 'active'
                ? 'border-emerald-500 bg-emerald-50/70 ring-2 ring-emerald-500/20'
                : 'border-emerald-200 bg-white hover:bg-emerald-50/40'
            }`}
          >
            <div className="flex items-center justify-between text-xs font-semibold text-emerald-700">
              <span>Active</span>
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" aria-hidden="true" />
            </div>
            <div className="mt-1 font-mono text-2xl font-extrabold tabular-nums text-emerald-800">{counts.active}</div>
          </button>

          <button
            type="button"
            onClick={() => setFilter('attention')}
            aria-pressed={filter === 'attention'}
            className={`rounded-2xl border p-4 text-left transition ${
              counts.away > 0
                ? 'border-amber-400 bg-amber-50 ring-2 ring-amber-400/30'
                : 'border-amber-200 bg-white hover:bg-amber-50/40'
            }`}
          >
            <div className="flex items-center justify-between text-xs font-bold text-amber-800">
              <span>Away Now</span>
              <span
                className={`h-2.5 w-2.5 rounded-full bg-amber-500 ${counts.away > 0 ? 'animate-ping' : ''}`}
                aria-hidden="true"
              />
            </div>
            <div className="mt-1 font-mono text-2xl font-extrabold tabular-nums text-amber-900">{counts.away}</div>
          </button>

          <button
            type="button"
            onClick={() => setFilter('attention')}
            aria-pressed={filter === 'attention'}
            className={`rounded-2xl border p-4 text-left transition ${
              counts.flagged > 0
                ? 'border-rose-400 bg-rose-50 ring-2 ring-rose-400/25'
                : 'border-rose-200 bg-white hover:bg-rose-50/40'
            }`}
          >
            <div className="flex items-center justify-between text-xs font-bold text-rose-700">
              <span>Flagged</span>
              <ShieldAlert className="h-4 w-4 text-rose-500" aria-hidden="true" />
            </div>
            <div className="mt-1 font-mono text-2xl font-extrabold tabular-nums text-rose-800">{counts.flagged}</div>
          </button>

          <button
            type="button"
            onClick={() => setFilter('disconnected')}
            aria-pressed={filter === 'disconnected'}
            className={`col-span-2 rounded-2xl border p-4 text-left transition sm:col-span-1 ${
              filter === 'disconnected'
                ? 'border-slate-500 bg-slate-100 ring-2 ring-slate-500/20'
                : 'border-slate-200 bg-white hover:bg-slate-50'
            }`}
          >
            <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
              <span>Disconnected</span>
              <WifiOff className="h-4 w-4 text-slate-400" aria-hidden="true" />
            </div>
            <div className="mt-1 font-mono text-2xl font-extrabold tabular-nums text-slate-800">
              {counts.disconnected}
            </div>
          </button>
        </section>

        {/* Real-Time Student Roster Table */}
        <section
          aria-labelledby="roster-heading"
          className="mt-6 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
            <div>
              <h2 id="roster-heading" className="text-base font-bold text-slate-900">
                Real-Time Student Roster
              </h2>
              <p className="text-xs text-slate-500">
                Click any student to expand their timestamped activity log. Away and flagged students surface to the top.
              </p>
            </div>

            <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1 text-xs font-semibold">
              {(
                [
                  ['all', `All (${counts.total})`],
                  ['attention', `Needs Attention (${counts.away + counts.flagged})`],
                  ['active', `Active (${counts.active})`],
                  ['disconnected', `Offline (${counts.disconnected})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  aria-pressed={filter === key}
                  className={`rounded-lg px-2.5 py-1 transition ${
                    filter === key ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {students.length === 0 ? (
            <div className="px-6 py-14 text-center">
              <Users className="mx-auto h-10 w-10 text-slate-300" aria-hidden="true" />
              <h3 className="mt-3 text-base font-bold text-slate-800">Waiting for students to join</h3>
              <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">
                Share join code <strong className="font-mono text-indigo-700">{session?.code ?? code}</strong> or click{' '}
                <strong>Copy Student Join Link</strong> above. Students appear here instantaneously as they enter.
              </p>
            </div>
          ) : filteredStudents.length === 0 ? (
            <div className="px-6 py-10 text-center text-sm text-slate-500">
              No students match the selected filter.{' '}
              <button type="button" onClick={() => setFilter('all')} className="font-semibold text-indigo-600 underline">
                Show all students
              </button>
            </div>
          ) : (
            <div
              tabIndex={0}
              role="region"
              aria-labelledby="roster-table-caption"
              className="fg-table-wrapper"
            >
              <table className="fg-roster-table text-left text-sm">
                <caption id="roster-table-caption" className="visually-hidden">
                  Live classroom student focus status, tab-out count, total away time, and expandable activity logs
                </caption>
                <thead className="bg-slate-50 text-xs font-bold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th scope="col" className="border-b border-slate-200 px-5 py-3">
                      Student
                    </th>
                    <th scope="col" className="border-b border-slate-200 px-5 py-3">
                      Status
                    </th>
                    <th scope="col" className="border-b border-slate-200 px-5 py-3">
                      Tab-Outs
                    </th>
                    <th scope="col" className="border-b border-slate-200 px-5 py-3">
                      Total Time Away
                    </th>
                    <th scope="col" className="border-b border-slate-200 px-5 py-3 text-right">
                      Activity Log
                    </th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-100">
                  {filteredStudents.map((student) => {
                    const displayStatus = getDisplayStatus(student);
                    const isExpanded = expandedIds.has(student.id);
                    const studentEvents = eventsByStudent.get(student.id) ?? [];
                    const isFlashing = Boolean(recentAlertStudentIds[student.id]);

                    const liveAwaySeconds =
                      student.status === 'away' && student.lastAwayAt
                        ? Math.max(0, Math.floor((serverNow - student.lastAwayAt) / 1000))
                        : 0;

                    const effectiveTotalAway =
                      student.totalAwaySeconds + (student.status === 'away' && !student.inGracePeriod ? liveAwaySeconds : 0);

                    const rowTint =
                      displayStatus === 'away'
                        ? 'bg-amber-50/90'
                        : displayStatus === 'flagged'
                        ? isFlashing
                          ? 'bg-rose-100/80'
                          : 'bg-rose-50/45'
                        : displayStatus === 'disconnected'
                        ? 'bg-slate-50/80'
                        : 'bg-white';

                    return (
                      <Fragment key={student.id}>
                        <tr
                          onClick={() => toggleExpand(student.id)}
                          className={`fg-student-row cursor-pointer transition-colors hover:bg-indigo-50/40 ${rowTint}`}
                        >
                          <th
                            scope="row"
                            className={`px-5 py-3.5 font-semibold text-slate-900 ${rowTint}`}
                          >
                            <div className="flex items-center gap-2.5">
                              <span
                                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold uppercase ${
                                  displayStatus === 'away'
                                    ? 'bg-amber-200 text-amber-900'
                                    : displayStatus === 'flagged'
                                    ? 'bg-rose-200 text-rose-900'
                                    : displayStatus === 'disconnected'
                                    ? 'bg-slate-200 text-slate-600'
                                    : 'bg-emerald-100 text-emerald-800'
                                }`}
                                aria-hidden="true"
                              >
                                {student.name.slice(0, 2)}
                              </span>
                              <div className="min-w-0">
                                <div className="truncate font-bold text-slate-900">{student.name}</div>
                                <div className="text-[11px] font-normal text-slate-500">
                                  Joined {formatClockTime(student.joinedAt)}
                                </div>
                              </div>
                            </div>
                          </th>

                          <td data-col-label="status" className="px-5 py-3.5 whitespace-nowrap">
                            {displayStatus === 'active' ? (
                              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800 ring-1 ring-emerald-200">
                                <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true" />
                                Active
                              </span>
                            ) : displayStatus === 'away' ? (
                              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-400 px-3 py-1 text-xs font-extrabold tabular-nums text-amber-950 shadow-xs">
                                <span className="h-2 w-2 rounded-full bg-amber-950 animate-pulse" aria-hidden="true" />
                                Away · {liveAwaySeconds}s
                                {student.inGracePeriod ? (
                                  <span className="ml-0.5 text-[10px] font-semibold opacity-80">(grace)</span>
                                ) : null}
                              </span>
                            ) : displayStatus === 'flagged' ? (
                              <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-600 px-3 py-1 text-xs font-bold text-white shadow-xs">
                                <span className="h-2 w-2 rounded-full bg-white" aria-hidden="true" />
                                Flagged
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-800 px-3 py-1 text-xs font-bold text-slate-100">
                                <span className="h-2 w-2 rounded-full bg-slate-400" aria-hidden="true" />
                                Disconnected
                              </span>
                            )}
                          </td>

                          <td data-col-label="tabouts" className="px-5 py-3.5 whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`inline-flex min-w-[2rem] items-center justify-center rounded-lg px-2 py-0.5 font-mono text-xs font-extrabold tabular-nums ${
                                  student.tabOutCount > 0
                                    ? 'bg-rose-100 text-rose-800 ring-1 ring-rose-200'
                                    : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {student.tabOutCount}
                              </span>
                              {student.fullscreenExitCount > 0 ? (
                                <span
                                  title="Fullscreen exits"
                                  className="inline-flex items-center gap-0.5 rounded-md bg-rose-50 px-1.5 py-0.5 text-[11px] font-semibold text-rose-700 ring-1 ring-rose-200"
                                >
                                  <Maximize2 className="h-2.5 w-2.5" aria-hidden="true" />
                                  {student.fullscreenExitCount}
                                </span>
                              ) : null}
                            </div>
                          </td>

                          <td data-col-label="away" className="px-5 py-3.5 font-mono text-xs font-bold tabular-nums text-slate-800 whitespace-nowrap">
                            {formatDuration(effectiveTotalAway)}
                          </td>

                          <td data-col-label="actions" className="px-5 py-3.5 text-right whitespace-nowrap">
                            <button
                              type="button"
                              aria-expanded={isExpanded}
                              aria-controls={`log-${student.id}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleExpand(student.id);
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                            >
                              {isExpanded ? (
                                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                              ) : (
                                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                              )}
                              {studentEvents.length} event{studentEvents.length === 1 ? '' : 's'}
                            </button>
                          </td>
                        </tr>

                        {isExpanded ? (
                          <tr id={`log-${student.id}`} className="bg-slate-50/90">
                            <td colSpan={5} className="px-6 py-4">
                              <div className="rounded-xl border border-slate-200 bg-white p-4">
                                <div className="flex items-center justify-between">
                                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                                    Activity Log — {student.name}
                                  </h3>
                                  <span className="text-xs text-slate-400">
                                    Most recent first
                                  </span>
                                </div>

                                {student.status === 'away' && student.lastAwayAt ? (
                                  <div className="mt-2.5 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
                                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden="true" />
                                    <span>
                                      {formatClockTime(student.lastAwayAt)} — Currently tabbed out ({liveAwaySeconds}s
                                      elapsed{student.inGracePeriod ? ', within grace period' : ''})
                                    </span>
                                  </div>
                                ) : null}

                                {studentEvents.length === 0 ? (
                                  <p className="mt-3 text-xs text-slate-500">
                                    No violations or disconnects recorded for {student.name}.
                                  </p>
                                ) : (
                                  <ul className="mt-3 space-y-1.5 text-xs text-slate-700">
                                    {studentEvents.map((ev) => (
                                      <li
                                        key={ev.id}
                                        className="flex items-center gap-2 rounded-lg bg-slate-50 px-3 py-2"
                                      >
                                        <span
                                          className={`h-2 w-2 shrink-0 rounded-full ${
                                            ev.type === 'tab_out'
                                              ? 'bg-amber-500'
                                              : ev.type === 'fullscreen_exit'
                                              ? 'bg-rose-500'
                                              : 'bg-slate-500'
                                          }`}
                                          aria-hidden="true"
                                        />
                                        <span className="font-medium">{describeEvent(ev)}</span>
                                      </li>
                                    ))}
                                  </ul>
                                )}
                              </div>
                            </td>
                          </tr>
                        ) : null}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>

      {/* Accessible Native Dialog for Ending Session Early */}
      <dialog
        ref={endDialogRef}
        aria-labelledby="end-dialog-title"
        className="fg-dialog m-auto w-[min(26rem,calc(100vw-2rem))] rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl"
      >
        <h2 id="end-dialog-title" className="text-lg font-bold text-slate-900">
          End this session now?
        </h2>
        <p className="mt-2 text-sm text-slate-600">
          Every student&apos;s embedded workspace will immediately close and lock to the &ldquo;Time&apos;s Up&rdquo;
          screen. You can still export the CSV report afterward.
        </p>
        <div className="mt-6 flex justify-end gap-2.5">
          <button
            type="button"
            onClick={() => endDialogRef.current?.close()}
            className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirmEnd}
            className="rounded-xl bg-rose-600 px-4 py-2 text-sm font-bold text-white shadow-sm hover:bg-rose-700"
          >
            Yes, End Session
          </button>
        </div>
      </dialog>

      {/* Accessible Top-Layer Toast Alerts */}
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
