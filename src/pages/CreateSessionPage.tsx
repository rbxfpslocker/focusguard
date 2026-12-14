import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Eye,
  Globe,
  Info,
  Loader2,
  Maximize2,
  Shield,
  Sparkles,
} from 'lucide-react';
import { Navbar } from '../components/Navbar';
import {
  checkEmbedApi,
  createSessionApi,
  normalizeTargetUrl,
  saveTeacherSessionToHistory,
} from '../lib/api';
import type { EmbedCheckResult } from '../../shared/types';

const DURATION_PRESETS = [15, 30, 45, 60];

const QUICK_EXAMPLES = [
  { label: 'Built-in Demo Quiz', url: '/demo-activity', title: 'Algebra & Science Practice Quiz' },
  { label: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/Solar_System', title: 'Wikipedia — Solar System' },
  { label: 'Desmos Calculator', url: 'https://www.desmos.com/scientific', title: 'Desmos Scientific Calculator' },
];

export function CreateSessionPage() {
  const navigate = useNavigate();

  const [targetUrl, setTargetUrl] = useState('');
  const [title, setTitle] = useState('');
  const [durationMinutes, setDurationMinutes] = useState(30);
  const [gracePeriodSeconds, setGracePeriodSeconds] = useState(3);
  const [requireFullscreen, setRequireFullscreen] = useState(false);

  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [embedCheck, setEmbedCheck] = useState<EmbedCheckResult | null>(null);
  const [checkingEmbed, setCheckingEmbed] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleUrlBlur = () => {
    if (targetUrl.trim()) {
      setTargetUrl(normalizeTargetUrl(targetUrl));
    }
  };

  const handleTestLink = async () => {
    setError(null);
    const normalized = normalizeTargetUrl(targetUrl);
    if (!normalized) {
      setError('Enter a target website URL before testing.');
      return;
    }
    setTargetUrl(normalized);
    setPreviewUrl(normalized);
    setCheckingEmbed(true);
    setEmbedCheck(null);

    try {
      const result = await checkEmbedApi(normalized);
      setEmbedCheck(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to test link');
    } finally {
      setCheckingEmbed(false);
    }
  };

  const applyPresetSite = (preset: { url: string; title: string }) => {
    setTargetUrl(preset.url);
    setTitle(preset.title);
    setPreviewUrl(preset.url);
    setError(null);
    setCheckingEmbed(true);
    checkEmbedApi(preset.url)
      .then(setEmbedCheck)
      .catch(() => {})
      .finally(() => setCheckingEmbed(false));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    const normalized = normalizeTargetUrl(targetUrl);
    if (!normalized) {
      setError('Please enter a target website URL.');
      return;
    }
    setTargetUrl(normalized);

    setSubmitting(true);
    try {
      const { session } = await createSessionApi({
        title: title.trim() || undefined,
        targetUrl: normalized,
        durationMinutes,
        gracePeriodSeconds,
        requireFullscreen,
      });
      saveTeacherSessionToHistory(session);
      navigate(`/teacher/${encodeURIComponent(session.code)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create session');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-dvh bg-slate-950 text-slate-100">
      <Navbar
        rightSlot={
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm font-medium text-slate-200 transition hover:bg-slate-800"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back
          </Link>
        }
      />

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:py-10">
        <div className="mb-8">
          <h1 className="text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
            Create a Monitored Session
          </h1>
          <p className="mt-1.5 text-sm text-slate-400">
            Choose the activity URL, verify that it embeds properly, configure monitoring sensitivity, and generate your
            6-character classroom code.
          </p>
        </div>

        <div className="grid gap-8 lg:grid-cols-12">
          {/* Left Form Column */}
          <form
            onSubmit={handleSubmit}
            className="space-y-6 rounded-2xl border border-slate-800 bg-slate-900/90 p-6 shadow-xl shadow-black/20 lg:col-span-7"
          >
            {/* Target Website URL */}
            <div>
              <label htmlFor="target-url" className="flex items-center gap-1.5 text-sm font-semibold text-white">
                <Globe className="h-4 w-4 text-indigo-400" aria-hidden="true" />
                Target Website URL
              </label>
              <p id="target-url-hint" className="mt-0.5 text-xs text-slate-400">
                Missing <code className="rounded bg-slate-800 px-1 py-0.5 text-slate-200">https://</code> will be added
                automatically.
              </p>

              <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                <input
                  id="target-url"
                  name="targetUrl"
                  type="text"
                  required
                  placeholder="https://en.wikipedia.org/wiki/Solar_System"
                  value={targetUrl}
                  onChange={(e) => setTargetUrl(e.target.value)}
                  onBlur={handleUrlBlur}
                  aria-describedby="target-url-hint"
                  className="fg-input flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                />
                <button
                  type="button"
                  onClick={handleTestLink}
                  disabled={checkingEmbed}
                  className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-indigo-500/40 bg-indigo-500/15 px-4 py-2.5 text-sm font-semibold text-indigo-300 transition hover:bg-indigo-500/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400 disabled:opacity-60"
                >
                  {checkingEmbed ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                  Test Link
                </button>
              </div>

              {/* Quick-fill embed-friendly presets */}
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-medium text-slate-400">Try an example:</span>
                {QUICK_EXAMPLES.map((ex) => (
                  <button
                    key={ex.label}
                    type="button"
                    onClick={() => applyPresetSite(ex)}
                    className="rounded-full border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:border-indigo-400/60 hover:bg-indigo-500/20 hover:text-indigo-200"
                  >
                    {ex.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Optional Activity Title */}
            <div>
              <label htmlFor="session-title" className="block text-sm font-semibold text-white">
                Session Title <span className="font-normal text-slate-500">(optional)</span>
              </label>
              <p id="session-title-hint" className="mt-0.5 text-xs text-slate-400">
                Shown in the student&apos;s slim top monitoring bar (defaults to website domain).
              </p>
              <input
                id="session-title"
                name="title"
                type="text"
                maxLength={80}
                placeholder="Period 3 — Reading Checkpoint"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                aria-describedby="session-title-hint"
                className="mt-1.5 block w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
              />
            </div>

            {/* Timer Duration */}
            <fieldset>
              <legend className="flex items-center gap-1.5 text-sm font-semibold text-white">
                <Clock className="h-4 w-4 text-indigo-400" aria-hidden="true" />
                Timer Duration (minutes)
              </legend>
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                {DURATION_PRESETS.map((mins) => {
                  const selected = durationMinutes === mins;
                  return (
                    <button
                      key={mins}
                      type="button"
                      onClick={() => setDurationMinutes(mins)}
                      aria-pressed={selected}
                      className={`rounded-xl border px-4 py-2 text-sm font-semibold transition ${
                        selected
                          ? 'border-indigo-400 bg-indigo-500 text-white shadow-sm shadow-indigo-500/25'
                          : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-indigo-400/60 hover:bg-slate-800'
                      }`}
                    >
                      {mins} min
                    </button>
                  );
                })}
                <div className="flex items-center gap-2">
                  <label htmlFor="custom-duration" className="sr-only">
                    Custom duration in minutes
                  </label>
                  <input
                    id="custom-duration"
                    type="number"
                    min={1}
                    max={240}
                    value={durationMinutes}
                    onChange={(e) => setDurationMinutes(Math.max(1, Math.min(240, Number(e.target.value) || 1)))}
                    className="w-24 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-semibold tabular-nums text-white focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                  />
                  <span className="text-xs font-medium text-slate-400">min</span>
                </div>
              </div>
            </fieldset>

            {/* Monitoring Settings */}
            <div className="space-y-4 rounded-xl border border-slate-800 bg-slate-950/70 p-4">
              <div className="flex items-center gap-1.5 text-sm font-bold text-white">
                <Shield className="h-4 w-4 text-indigo-400" aria-hidden="true" />
                Monitoring Settings
              </div>

              {/* Require Fullscreen Toggle */}
              <div className="flex items-start justify-between gap-4">
                <div>
                  <label htmlFor="require-fullscreen" className="flex items-center gap-1.5 text-sm font-semibold text-slate-100">
                    <Maximize2 className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                    Require Fullscreen Mode
                  </label>
                  <p className="mt-0.5 text-xs text-slate-400">
                    Prompts students to stay in fullscreen and immediately flags your dashboard if they press Esc or exit.
                  </p>
                </div>
                <button
                  id="require-fullscreen"
                  type="button"
                  role="switch"
                  aria-checked={requireFullscreen}
                  onClick={() => setRequireFullscreen((v) => !v)}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400 ${
                    requireFullscreen ? 'bg-indigo-500' : 'bg-slate-700'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition ${
                      requireFullscreen ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              <hr className="border-slate-800" />

              {/* Configurable Grace Period */}
              <div>
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="grace-period" className="text-sm font-semibold text-slate-100">
                    Grace Period
                  </label>
                  <span className="rounded-lg bg-indigo-500/20 px-2.5 py-0.5 font-mono text-xs font-bold tabular-nums text-indigo-300 ring-1 ring-indigo-500/30">
                    {gracePeriodSeconds === 0 ? '0s (Instant)' : `${gracePeriodSeconds} seconds`}
                  </span>
                </div>
                <p id="grace-hint" className="mt-0.5 text-xs text-slate-400">
                  Wait this long before counting a tab-out violation and playing an alert chime, preventing false alerts
                  from accidental clicks or OS notifications.
                </p>
                <div className="mt-2.5 flex items-center gap-3">
                  <input
                    id="grace-period"
                    type="range"
                    min={0}
                    max={15}
                    step={1}
                    value={gracePeriodSeconds}
                    onChange={(e) => setGracePeriodSeconds(Number(e.target.value))}
                    aria-describedby="grace-hint"
                    className="h-2 flex-1 cursor-pointer accent-indigo-400"
                  />
                  <div className="flex gap-1">
                    {[0, 3, 5, 10].map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        onClick={() => setGracePeriodSeconds(sec)}
                        className={`rounded-md px-2 py-1 text-xs font-semibold tabular-nums transition ${
                          gracePeriodSeconds === sec
                            ? 'bg-indigo-500 text-white'
                            : 'bg-slate-900 text-slate-300 ring-1 ring-slate-700 hover:bg-slate-800'
                        }`}
                      >
                        {sec}s
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {error ? (
              <div
                role="alert"
                className="rounded-xl border border-rose-500/40 bg-rose-950/60 px-4 py-3 text-sm font-medium text-rose-200"
              >
                {error}
              </div>
            ) : null}

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-500 px-5 py-3.5 text-base font-semibold text-white shadow-sm shadow-indigo-500/25 transition hover:bg-indigo-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                  Generating Session...
                </>
              ) : (
                <>
                  <Sparkles className="h-5 w-5" aria-hidden="true" />
                  Generate Session Code
                </>
              )}
            </button>
          </form>

          {/* Right Embed Compatibility Preview Column */}
          <aside className="flex flex-col rounded-2xl border border-slate-800 bg-slate-900/90 p-6 shadow-xl shadow-black/20 lg:col-span-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold text-white">Embed Compatibility Preview</h2>
              <span className="rounded-full bg-slate-800 px-2.5 py-0.5 text-xs font-semibold text-slate-300">
                Pre-Class Check
              </span>
            </div>

            <div className="mt-3 flex items-start gap-2.5 rounded-xl border border-amber-500/35 bg-amber-950/40 p-3.5 text-xs leading-relaxed text-amber-100">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
              <p>
                Some websites (such as <strong>Google Docs</strong>, banking sites, or pages with strict{' '}
                <code className="rounded bg-amber-500/20 px-1 font-mono text-[11px] text-amber-200">X-Frame-Options</code> /{' '}
                <code className="rounded bg-amber-500/20 px-1 font-mono text-[11px] text-amber-200">frame-ancestors</code>{' '}
                headers) block iframe embedding. Click <strong>Test Link</strong> to confirm the site renders below before
                starting class.
              </p>
            </div>

            {embedCheck ? (
              <div
                className={`mt-3 flex items-start gap-2.5 rounded-xl border p-3 text-xs font-medium ${
                  embedCheck.likelyBlocked
                    ? 'border-rose-500/40 bg-rose-950/50 text-rose-200'
                    : 'border-emerald-500/40 bg-emerald-950/50 text-emerald-200'
                }`}
              >
                {embedCheck.likelyBlocked ? (
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
                )}
                <span>{embedCheck.reason}</span>
              </div>
            ) : null}

            <div className="mt-4 flex flex-1 flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-950">
              <div className="flex items-center gap-2 border-b border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-400">
                <span className="h-2.5 w-2.5 rounded-full bg-rose-500/80" aria-hidden="true" />
                <span className="h-2.5 w-2.5 rounded-full bg-amber-400/80" aria-hidden="true" />
                <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/80" aria-hidden="true" />
                <span className="ml-1 truncate font-mono text-[11px] text-slate-400">
                  {previewUrl || 'Preview frame waiting for URL...'}
                </span>
              </div>

              {previewUrl ? (
                <iframe
                  key={previewUrl}
                  src={previewUrl}
                  title="Target website embed compatibility preview"
                  className="h-80 w-full flex-1 bg-slate-950 lg:min-h-[340px]"
                  sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
                />
              ) : (
                <div className="flex min-h-[280px] flex-1 flex-col items-center justify-center p-6 text-center text-slate-400">
                  <Eye className="h-8 w-8 text-slate-600" aria-hidden="true" />
                  <p className="mt-3 text-sm font-medium text-slate-200">No preview loaded yet</p>
                  <p className="mt-1 max-w-xs text-xs text-slate-400">
                    Enter a URL on the left and click <strong className="text-slate-200">Test Link</strong> to see exactly
                    what students will view.
                  </p>
                </div>
              )}
            </div>
          </aside>
        </div>
      </main>
    </div>
  );
}
