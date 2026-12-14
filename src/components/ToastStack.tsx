import { useEffect, useRef } from 'react';
import { AlertTriangle, Maximize2, WifiOff, X } from 'lucide-react';
import type { TeacherAlert } from '../../shared/types';
import { formatClockTime } from '../lib/format';

interface ToastStackProps {
  toasts: TeacherAlert[];
  onDismiss: (id: string) => void;
}

// Feature-detect native Popover API and load polyfill only when unsupported
let polyfillLoaded = false;
function ensurePopoverSupport() {
  if (polyfillLoaded || typeof HTMLElement === 'undefined') return;
  if (!Object.hasOwn(HTMLElement.prototype, 'popover')) {
    polyfillLoaded = true;
    import('@oddbird/popover-polyfill').catch(() => {});
  }
}

export function ToastStack({ toasts, onDismiss }: ToastStackProps) {
  const stackRef = useRef<HTMLDivElement | null>(null);
  const liveRegionRef = useRef<HTMLDivElement | null>(null);
  const announcedIdsRef = useRef<Set<string>>(new Set());
  const pausedRef = useRef(false);

  useEffect(() => {
    ensurePopoverSupport();
  }, []);

  // Show/hide the top-layer manual popover container based on active toasts
  useEffect(() => {
    const el = stackRef.current as (HTMLDivElement & { showPopover?: () => void; hidePopover?: () => void }) | null;
    if (!el) return;

    try {
      if (toasts.length > 0) {
        if (!el.matches(':popover-open')) {
          el.showPopover?.();
        }
      } else if (el.matches(':popover-open')) {
        el.hidePopover?.();
      }
    } catch {
      // Fallback if polyfill is still initializing
    }
  }, [toasts.length]);

  // Announce new toasts using modern ariaNotify() with ARIA live-region fallback
  useEffect(() => {
    const newest = toasts.find((t) => !announcedIdsRef.current.has(t.id));
    if (!newest) return;
    announcedIdsRef.current.add(newest.id);

    const doc = document as Document & { ariaNotify?: (msg: string, opts?: { priority?: string }) => void };
    if (typeof doc.ariaNotify === 'function') {
      doc.ariaNotify(newest.message, { priority: 'high' });
    } else if (liveRegionRef.current) {
      liveRegionRef.current.textContent = '';
      window.setTimeout(() => {
        if (liveRegionRef.current) {
          liveRegionRef.current.textContent = newest.message;
        }
      }, 30);
    }
  }, [toasts]);

  // Auto-dismiss older toasts after 8s unless user is focused/hovering inside the stack
  useEffect(() => {
    if (toasts.length === 0) return;
    const timer = window.setInterval(() => {
      if (pausedRef.current) return;
      const now = Date.now();
      for (const toast of toasts) {
        if (now - toast.timestamp > 8000) {
          onDismiss(toast.id);
          break;
        }
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [toasts, onDismiss]);

  return (
    <>
      <p className="visually-hidden">Screen reader alert notifications</p>
      <div ref={liveRegionRef} aria-live="assertive" className="visually-hidden" />

      <div
        ref={stackRef}
        role="region"
        aria-label="Session alert notifications"
        className="fg-toast-stack"
        {...({ popover: 'manual' } as Record<string, string>)}
        onFocusCapture={() => {
          pausedRef.current = true;
        }}
        onBlurCapture={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            pausedRef.current = false;
          }
        }}
        onMouseEnter={() => {
          pausedRef.current = true;
        }}
        onMouseLeave={() => {
          pausedRef.current = false;
        }}
      >
        {toasts.map((toast) => {
          const isTabOut = toast.type === 'tab_out';
          const isFs = toast.type === 'fullscreen_exit';

          return (
            <div
              key={toast.id}
              className={`flex items-start gap-3 rounded-xl border p-3.5 shadow-xl backdrop-blur-md ${
                isTabOut
                  ? 'border-amber-500/50 bg-amber-950/95 text-amber-100'
                  : isFs
                  ? 'border-rose-500/50 bg-rose-950/95 text-rose-100'
                  : 'border-slate-700 bg-slate-900/95 text-slate-100'
              }`}
            >
              <span
                className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                  isTabOut
                    ? 'bg-amber-500/20 text-amber-300'
                    : isFs
                    ? 'bg-rose-500/20 text-rose-300'
                    : 'bg-slate-800 text-slate-300'
                }`}
                aria-hidden="true"
              >
                {isTabOut ? (
                  <AlertTriangle className="h-4 w-4" />
                ) : isFs ? (
                  <Maximize2 className="h-4 w-4" />
                ) : (
                  <WifiOff className="h-4 w-4" />
                )}
              </span>

              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold leading-snug">{toast.message}</p>
                <p
                  className={`mt-0.5 text-xs ${
                    isTabOut ? 'text-amber-300/80' : isFs ? 'text-rose-300/80' : 'text-slate-400'
                  }`}
                >
                  {formatClockTime(toast.timestamp)}
                </p>
              </div>

              <button
                type="button"
                onClick={() => onDismiss(toast.id)}
                aria-label={`Dismiss alert for ${toast.studentName}`}
                className={`rounded-lg p-1 transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400 ${
                  isTabOut
                    ? 'text-amber-300 hover:bg-amber-500/20'
                    : isFs
                    ? 'text-rose-300 hover:bg-rose-500/20'
                    : 'text-slate-400 hover:bg-slate-800'
                }`}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          );
        })}
      </div>
    </>
  );
}
