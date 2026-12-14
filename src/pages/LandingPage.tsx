import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Clock,
  ExternalLink,
  History,
  PlusCircle,
  Radio,
  ShieldCheck,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { Navbar } from '../components/Navbar';
import { safeExitFullscreen } from '../hooks/useFocusMonitor';
import {
  formatCodeInput,
  getSessionApi,
  getTeacherHistory,
  joinSessionApi,
  removeTeacherSessionFromHistory,
  saveStoredStudentIdentity,
  type SavedTeacherSession,
} from '../lib/api';
import type { SessionStatus } from '../../shared/types';
import { formatDateTime } from '../lib/format';

export function LandingPage() {
  const navigate = useNavigate();

  const [code, setCode] = useState('');
  const [studentName, setStudentName] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);

  const [history, setHistory] = useState<SavedTeacherSession[]>(() => getTeacherHistory());
  const [statusByCode, setStatusByCode] = useState<Record<string, { status: SessionStatus; count: number }>>({});

  // Ensure any leftover fullscreen state from a previously ended session is cleared on the landing page
  useEffect(() => {
    safeExitFullscreen();
  }, []);

  // Hydrate live statuses for teacher's local recent sessions
  useEffect(() => {
    let active = true;
    const recent = getTeacherHistory();
    setHistory(recent);

    Promise.all(
      recent.map(async (item) => {
        try {
          const snap = await getSessionApi(item.code);
          return [item.code, { status: snap.session.status, count: snap.students.length }] as const;
        } catch {
          return null;
        }
      })
    ).then((entries) => {
      if (!active) return;
      const map: Record<string, { status: SessionStatus; count: number }> = {};
      for (const entry of entries) {
        if (entry) map[entry[0]] = entry[1];
      }
      setStatusByCode(map);
    });

    return () => {
      active = false;
    };
  }, []);

  const handleJoinSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setJoinError(null);

    const formatted = formatCodeInput(code);
    if (formatted.replace('-', '').length !== 6) {
      setJoinError('Please enter a valid 6-character session code (e.g. K7M-92P).');
      return;
    }
    if (!studentName.trim()) {
      setJoinError('Please enter your name before joining.');
      return;
    }

    setJoining(true);
    try {
      const result = await joinSessionApi(formatted, { name: studentName.trim() });
      saveStoredStudentIdentity(result.session.code, {
        studentId: result.student.id,
        name: result.student.name,
      });
      navigate(`/session/${encodeURIComponent(result.session.code)}`);
    } catch (err) {
      setJoinError(err instanceof Error ? err.message : 'Unable to join session');
    } finally {
      setJoining(false);
    }
  };

  const handleRemoveHistory = (itemCode: string) => {
    removeTeacherSessionFromHistory(itemCode);
    setHistory((prev) => prev.filter((item) => item.code !== itemCode));
  };

  return (
    <div className="min-h-dvh bg-gradient-to-b from-slate-950 via-slate-950 to-indigo-950/40 text-slate-100">
      <Navbar
        rightSlot={
          <Link
            to="/create"
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3.5 py-2 text-sm font-semibold text-white shadow-sm shadow-indigo-500/20 transition hover:bg-indigo-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400"
          >
            <PlusCircle className="h-4 w-4" aria-hidden="true" />
            New Session
          </Link>
        }
      />

      <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:py-14">
        <div className="mx-auto max-w-2xl text-center">
          <div className="inline-flex items-center gap-2 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-3.5 py-1 text-xs font-semibold text-indigo-300">
            <Radio className="h-3.5 w-3.5 animate-pulse" aria-hidden="true" />
            Real-time classroom focus monitoring — no student accounts required
          </div>
          <h1 className="mt-4 text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
            Keep every student focused on the right tab.
          </h1>
          <p className="mt-3 text-base text-slate-400">
            Share one link and a 6-character join code. Monitor tab switches, fullscreen exits, and time away live from
            a single high-contrast dashboard.
          </p>
        </div>

        {/* Clean Split Interface: Student vs Teacher */}
        <div className="mt-10 grid gap-6 lg:grid-cols-2 lg:gap-8">
          {/* Student Panel */}
          <section
            aria-labelledby="student-join-heading"
            className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-slate-900/90 p-6 shadow-xl shadow-black/20 sm:p-8"
          >
            <div>
              <div className="flex items-center gap-3">
                <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
                  <UserCheck className="h-6 w-6" aria-hidden="true" />
                </span>
                <div>
                  <h2 id="student-join-heading" className="text-xl font-bold text-white">
                    I&apos;m a Student
                  </h2>
                  <p className="text-sm text-slate-400">Enter your teacher&apos;s code to join immediately.</p>
                </div>
              </div>

              <form onSubmit={handleJoinSubmit} className="mt-6 space-y-5" noValidate>
                <div>
                  <label htmlFor="session-code" className="block text-sm font-semibold text-slate-200">
                    Session Code
                  </label>
                  <p id="session-code-hint" className="mt-0.5 text-xs text-slate-400">
                    6-character code displayed on your teacher&apos;s screen (e.g., K7M-92P).
                  </p>
                  <input
                    id="session-code"
                    name="code"
                    type="text"
                    required
                    pattern="[A-Za-z0-9]{3}-?[A-Za-z0-9]{3}"
                    maxLength={7}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="K7M-92P"
                    value={code}
                    onChange={(e) => {
                      setCode(formatCodeInput(e.target.value));
                      if (joinError) setJoinError(null);
                    }}
                    aria-describedby="session-code-hint"
                    className="fg-input mt-1.5 block w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 font-mono text-lg font-bold uppercase tracking-widest text-white placeholder:font-normal placeholder:tracking-normal placeholder:text-slate-500 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                  />
                  <p className="fg-error-msg mt-1.5 items-center gap-1.5 text-xs font-medium text-rose-400">
                    <span role="img" aria-label="Error">
                      !
                    </span>
                    Enter all 6 letters/numbers from your teacher&apos;s code.
                  </p>
                </div>

                <div>
                  <label htmlFor="student-name" className="block text-sm font-semibold text-slate-200">
                    Your Name
                  </label>
                  <p id="student-name-hint" className="mt-0.5 text-xs text-slate-400">
                    Use your real first and last name so your teacher recognizes you on the roster.
                  </p>
                  <input
                    id="student-name"
                    name="studentName"
                    type="text"
                    required
                    minLength={1}
                    maxLength={60}
                    autoComplete="name"
                    placeholder="Maya Patel"
                    value={studentName}
                    onChange={(e) => {
                      setStudentName(e.target.value);
                      if (joinError) setJoinError(null);
                    }}
                    aria-describedby="student-name-hint"
                    className="fg-input mt-1.5 block w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-base text-white placeholder:text-slate-500 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                  />
                  <p className="fg-error-msg mt-1.5 items-center gap-1.5 text-xs font-medium text-rose-400">
                    <span role="img" aria-label="Error">
                      !
                    </span>
                    Please enter your name to join the class.
                  </p>
                </div>

                {joinError ? (
                  <div
                    role="alert"
                    className="rounded-xl border border-rose-500/40 bg-rose-950/60 px-4 py-3 text-sm font-medium text-rose-200"
                  >
                    {joinError}
                  </div>
                ) : null}

                <button
                  type="submit"
                  disabled={joining}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 py-3.5 text-base font-semibold text-slate-950 shadow-sm shadow-emerald-500/20 transition hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {joining ? 'Joining Session...' : 'Join Session'}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </form>
            </div>

            <div className="mt-6 flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3.5 py-2.5 text-xs text-slate-400">
              <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
              <span>Refreshing the page keeps your place automatically — no login needed.</span>
            </div>
          </section>

          {/* Teacher Panel */}
          <section
            aria-labelledby="teacher-panel-heading"
            className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-slate-900/90 p-6 shadow-xl shadow-black/20 sm:p-8"
          >
            <div>
              <div className="flex items-center gap-3">
                <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-400 ring-1 ring-indigo-500/30">
                  <ShieldCheck className="h-6 w-6" aria-hidden="true" />
                </span>
                <div>
                  <h2 id="teacher-panel-heading" className="text-xl font-bold text-white">
                    I&apos;m a Teacher
                  </h2>
                  <p className="text-sm text-slate-400">Launch a monitored workspace and track focus in real time.</p>
                </div>
              </div>

              <div className="mt-6 rounded-xl border border-indigo-500/25 bg-indigo-950/35 p-5">
                <ul className="space-y-2 text-sm text-slate-300">
                  <li className="flex items-start gap-2">
                    <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-indigo-400" aria-hidden="true" />
                    <span>Test embed compatibility before class starts</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-indigo-400" aria-hidden="true" />
                    <span>Live Active / Away / Flagged / Disconnected roster with chime alerts</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-indigo-400" aria-hidden="true" />
                    <span>One-click CSV report export with full event timestamps</span>
                  </li>
                </ul>

                <Link
                  to="/create"
                  className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-500 px-5 py-3.5 text-base font-semibold text-white shadow-sm shadow-indigo-500/25 transition hover:bg-indigo-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400"
                >
                  <PlusCircle className="h-5 w-5" aria-hidden="true" />
                  Create a New Session
                </Link>
              </div>

              {/* Teacher Local Session History */}
              <div className="mt-6">
                <div className="flex items-center justify-between">
                  <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-400">
                    <History className="h-3.5 w-3.5" aria-hidden="true" />
                    Your Recent Sessions
                  </h3>
                  <span className="text-xs text-slate-500">Saved locally in this browser</span>
                </div>

                {history.length === 0 ? (
                  <p className="mt-3 rounded-xl border border-dashed border-slate-800 px-4 py-5 text-center text-sm text-slate-400">
                    No sessions created yet. Click <strong className="text-slate-200">Create a New Session</strong> to get
                    started.
                  </p>
                ) : (
                  <ul className="mt-3 divide-y divide-slate-800 rounded-xl border border-slate-800 bg-slate-950/60">
                    {history.map((item) => {
                      const live = statusByCode[item.code];
                      return (
                        <li key={item.code} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                          <Link
                            to={`/teacher/${encodeURIComponent(item.code)}`}
                            className="group min-w-0 flex-1 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400"
                          >
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-sm font-bold text-indigo-300 group-hover:underline">
                                {item.code}
                              </span>
                              {live ? (
                                <span
                                  className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                                    live.status === 'active'
                                      ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/30'
                                      : live.status === 'waiting'
                                      ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/30'
                                      : 'bg-slate-800 text-slate-300'
                                  }`}
                                >
                                  {live.status === 'active'
                                    ? `Live · ${live.count}`
                                    : live.status === 'waiting'
                                    ? `Waiting · ${live.count}`
                                    : 'Ended'}
                                </span>
                              ) : null}
                            </div>
                            <div className="mt-0.5 flex items-center gap-2 text-xs text-slate-400">
                              <span className="truncate font-medium text-slate-200">{item.title || item.targetUrl}</span>
                              <span>·</span>
                              <span className="inline-flex shrink-0 items-center gap-1 text-slate-400">
                                <Clock className="h-3 w-3" aria-hidden="true" />
                                {formatDateTime(item.createdAt)}
                              </span>
                            </div>
                          </Link>

                          <div className="flex shrink-0 items-center gap-1">
                            <Link
                              to={`/teacher/${encodeURIComponent(item.code)}`}
                              aria-label={`Open dashboard for ${item.code}`}
                              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-indigo-500/20 hover:text-indigo-300"
                            >
                              <ExternalLink className="h-4 w-4" />
                            </Link>
                            <button
                              type="button"
                              onClick={() => handleRemoveHistory(item.code)}
                              aria-label={`Remove ${item.code} from recent history`}
                              className="rounded-lg p-1.5 text-slate-500 transition hover:bg-rose-500/15 hover:text-rose-400"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
