import { useCallback, useEffect, useRef, useState } from 'react';
import type { ClientWsMessage, SessionStatus } from '../../shared/types';

export interface FocusViolationNotice {
  id: string;
  kind: 'tab_out' | 'fullscreen_exit';
  message: string;
  durationSeconds?: number;
}

interface UseFocusMonitorOptions {
  code: string;
  studentId: string | null;
  sessionStatus: SessionStatus | null;
  gracePeriodSeconds: number;
  requireFullscreen: boolean;
  connected: boolean;
  sendMessage: (msg: ClientWsMessage) => void;
}

export interface UseFocusMonitorResult {
  isAway: boolean;
  isFullscreen: boolean;
  hasEnteredFullscreen: boolean;
  fullscreenError: string | null;
  notice: FocusViolationNotice | null;
  dismissNotice: () => void;
  enterFullscreen: () => Promise<void>;
  exitFullscreen: () => Promise<void>;
}

type FullscreenDoc = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};

type FullscreenEl = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

export function getFullscreenElement(): Element | null {
  if (typeof document === 'undefined') return null;
  const doc = document as FullscreenDoc;
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

export async function safeExitFullscreen(): Promise<boolean> {
  if (typeof document === 'undefined') return true;
  const doc = document as FullscreenDoc;
  if (!getFullscreenElement()) return true;
  try {
    if (typeof doc.exitFullscreen === 'function') {
      await doc.exitFullscreen();
    } else if (typeof doc.webkitExitFullscreen === 'function') {
      await doc.webkitExitFullscreen();
    }
    return !getFullscreenElement();
  } catch {
    return false;
  }
}

/**
 * Reliable, low-false-positive focus monitoring hook:
 * 1. Primary detection via document `visibilitychange`.
 * 2. Iframe-safe `window.blur` detection checking `document.activeElement?.tagName === 'IFRAME'`.
 * 3. `fullscreenchange` + polling/visibility sync when `requireFullscreen` is enabled.
 * 4. Configurable grace period so accidental clicks / brief notifications don't penalize.
 * 5. Heartbeat pings (5s) + `pagehide` sendBeacon for accurate Disconnected detection.
 */
export function useFocusMonitor({
  code,
  studentId,
  sessionStatus,
  gracePeriodSeconds,
  requireFullscreen,
  connected,
  sendMessage,
}: UseFocusMonitorOptions): UseFocusMonitorResult {
  const [isAway, setIsAway] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(() => Boolean(getFullscreenElement()));
  const [hasEnteredFullscreen, setHasEnteredFullscreen] = useState(false);
  const [fullscreenError, setFullscreenError] = useState<string | null>(null);
  const [notice, setNotice] = useState<FocusViolationNotice | null>(null);

  const awayStartRef = useRef<number | null>(null);
  const blurCheckTimerRef = useRef<number | null>(null);
  const enteredFullscreenRef = useRef(false);
  const sendMessageRef = useRef(sendMessage);
  sendMessageRef.current = sendMessage;

  const isActiveSession = sessionStatus === 'active' && Boolean(studentId);

  const dismissNotice = useCallback(() => {
    setNotice(null);
  }, []);

  const syncFullscreenState = useCallback(() => {
    const active = Boolean(getFullscreenElement());
    setIsFullscreen(active);
    if (active) {
      enteredFullscreenRef.current = true;
      setHasEnteredFullscreen(true);
      setFullscreenError(null);
    }
    return active;
  }, []);

  const enterFullscreen = useCallback(async () => {
    setFullscreenError(null);
    try {
      if (!getFullscreenElement()) {
        const el = document.documentElement as FullscreenEl;
        if (typeof el.requestFullscreen === 'function') {
          await el.requestFullscreen();
        } else if (typeof el.webkitRequestFullscreen === 'function') {
          await el.webkitRequestFullscreen();
        } else {
          setFullscreenError('This browser does not support automatic fullscreen mode.');
          return;
        }
      }
      const active = Boolean(getFullscreenElement());
      setIsFullscreen(active);
      if (active) {
        enteredFullscreenRef.current = true;
        setHasEnteredFullscreen(true);
      }
    } catch {
      setIsFullscreen(Boolean(getFullscreenElement()));
      setFullscreenError('Fullscreen was blocked by the browser. Click the button again to enter fullscreen.');
    }
  }, []);

  const exitFullscreen = useCallback(async () => {
    await safeExitFullscreen();
    setIsFullscreen(Boolean(getFullscreenElement()));
  }, []);

  // Reset per-session monitor refs when joining a different session or student identity
  useEffect(() => {
    awayStartRef.current = null;
    setIsAway(false);
    setNotice(null);
    setFullscreenError(null);
    const active = Boolean(getFullscreenElement());
    setIsFullscreen(active);
    enteredFullscreenRef.current = active;
    setHasEnteredFullscreen(active);
  }, [code, studentId]);

  // Automatically exit fullscreen when session ends — and retry on visibility/focus
  // in case the tab was in the background when the teacher ended the session.
  useEffect(() => {
    if (sessionStatus !== 'ended') return;

    awayStartRef.current = null;
    setIsAway(false);

    const attemptExit = async () => {
      const exited = await safeExitFullscreen();
      setIsFullscreen(Boolean(getFullscreenElement()));
      return exited;
    };

    attemptExit();

    const handleWake = () => {
      if (!document.hidden && getFullscreenElement()) {
        attemptExit();
      }
    };

    document.addEventListener('visibilitychange', handleWake);
    window.addEventListener('focus', handleWake);
    return () => {
      document.removeEventListener('visibilitychange', handleWake);
      window.removeEventListener('focus', handleWake);
    };
  }, [sessionStatus]);

  // Re-sync fullscreen state whenever session becomes active (e.g. waiting -> active or rejoin)
  useEffect(() => {
    if (!isActiveSession || !requireFullscreen) return;

    syncFullscreenState();

    // Defensive sync on focus/visibility/resize and short interval so React state
    // can never drift from real document.fullscreenElement after a session transition.
    const handleSync = () => {
      syncFullscreenState();
    };

    window.addEventListener('focus', handleSync);
    window.addEventListener('resize', handleSync);
    document.addEventListener('visibilitychange', handleSync);
    const pollId = window.setInterval(handleSync, 500);

    return () => {
      window.removeEventListener('focus', handleSync);
      window.removeEventListener('resize', handleSync);
      document.removeEventListener('visibilitychange', handleSync);
      clearInterval(pollId);
    };
  }, [isActiveSession, requireFullscreen, syncFullscreenState]);

  // Core visibilitychange + iframe-safe blur tracking
  useEffect(() => {
    if (!isActiveSession || !studentId) {
      awayStartRef.current = null;
      setIsAway(false);
      return;
    }

    const beginAway = (reason: 'visibility' | 'blur') => {
      if (awayStartRef.current !== null) return;
      const now = Date.now();
      awayStartRef.current = now;
      setIsAway(true);
      sendMessageRef.current({
        type: 'away_start',
        studentId,
        timestamp: now,
        reason,
      });
    };

    const endAway = () => {
      if (blurCheckTimerRef.current !== null) {
        clearTimeout(blurCheckTimerRef.current);
        blurCheckTimerRef.current = null;
      }
      if (awayStartRef.current === null) return;

      const startedAt = awayStartRef.current;
      const now = Date.now();
      const elapsedMs = now - startedAt;
      awayStartRef.current = null;
      setIsAway(false);

      sendMessageRef.current({
        type: 'away_end',
        studentId,
        timestamp: now,
      });

      const graceMs = Math.max(0, gracePeriodSeconds) * 1000;
      if (elapsedMs >= graceMs) {
        const seconds = Math.max(1, Math.round(elapsedMs / 1000));
        setNotice({
          id: `${now}`,
          kind: 'tab_out',
          durationSeconds: seconds,
          message: `You left the session tab for ${seconds} second${seconds === 1 ? '' : 's'}. Your teacher has been notified.`,
        });
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        if (blurCheckTimerRef.current !== null) {
          clearTimeout(blurCheckTimerRef.current);
          blurCheckTimerRef.current = null;
        }
        beginAway('visibility');
      } else {
        endAway();
      }
    };

    const handleWindowBlur = () => {
      // If tab became hidden, visibilitychange handles it immediately
      if (document.hidden) return;
      if (blurCheckTimerRef.current !== null) {
        clearTimeout(blurCheckTimerRef.current);
      }
      // Wait 50ms so document.activeElement reliably settles on IFRAME when clicking inside the embedded site
      blurCheckTimerRef.current = window.setTimeout(() => {
        blurCheckTimerRef.current = null;
        if (document.hidden) return;
        const activeEl = document.activeElement;
        if (activeEl && activeEl.tagName === 'IFRAME') {
          // Student clicked inside the embedded activity iframe — NOT a tab-out!
          return;
        }
        if (document.hasFocus()) return;
        beginAway('blur');
      }, 50);
    };

    const handleWindowFocus = () => {
      if (!document.hidden) {
        endAway();
      }
    };

    // Detect if the student was already hidden when the session started
    if (document.hidden) {
      beginAway('visibility');
    }

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('focus', handleWindowFocus);

    return () => {
      if (blurCheckTimerRef.current !== null) {
        clearTimeout(blurCheckTimerRef.current);
        blurCheckTimerRef.current = null;
      }
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('focus', handleWindowFocus);
    };
  }, [isActiveSession, studentId, gracePeriodSeconds]);

  // Fullscreen detection (when enabled by teacher)
  useEffect(() => {
    const handleFullscreenChange = () => {
      const nowFullscreen = Boolean(getFullscreenElement());
      setIsFullscreen(nowFullscreen);

      if (nowFullscreen) {
        enteredFullscreenRef.current = true;
        setHasEnteredFullscreen(true);
        setFullscreenError(null);
        return;
      }

      // Exited fullscreen during an active session where fullscreen is required
      if (isActiveSession && requireFullscreen && studentId && enteredFullscreenRef.current) {
        const now = Date.now();
        sendMessageRef.current({
          type: 'fullscreen_exit',
          studentId,
          timestamp: now,
        });
        setNotice({
          id: `fs-${now}`,
          kind: 'fullscreen_exit',
          message: 'You exited fullscreen mode. Your teacher has been notified — please return to fullscreen.',
        });
      }
    };

    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
    };
  }, [isActiveSession, requireFullscreen, studentId]);

  // Heartbeat every 5s + pagehide beacon disconnect
  useEffect(() => {
    if (!studentId || !code || sessionStatus === 'ended') return;

    const sendHeartbeat = () => {
      if (connected) {
        sendMessageRef.current({ type: 'heartbeat', studentId });
      }
    };

    sendHeartbeat();
    const interval = window.setInterval(sendHeartbeat, 5000);

    const handlePageHide = () => {
      const payload = JSON.stringify({ studentId });
      if (navigator.sendBeacon) {
        navigator.sendBeacon(`/api/sessions/${encodeURIComponent(code)}/beacon-disconnect`, payload);
      }
    };

    window.addEventListener('pagehide', handlePageHide);
    return () => {
      clearInterval(interval);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [code, studentId, sessionStatus, connected]);

  return {
    isAway,
    isFullscreen,
    hasEnteredFullscreen,
    fullscreenError,
    notice,
    dismissNotice,
    enterFullscreen,
    exitFullscreen,
  };
}
