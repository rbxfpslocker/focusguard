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
  notice: FocusViolationNotice | null;
  dismissNotice: () => void;
  enterFullscreen: () => Promise<void>;
  exitFullscreen: () => Promise<void>;
}

/**
 * Reliable, low-false-positive focus monitoring hook:
 * 1. Primary detection via document `visibilitychange`.
 * 2. Iframe-safe `window.blur` detection checking `document.activeElement?.tagName === 'IFRAME'`.
 * 3. `fullscreenchange` detection when `requireFullscreen` is enabled.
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
  const [isFullscreen, setIsFullscreen] = useState(
    () => typeof document !== 'undefined' && Boolean(document.fullscreenElement)
  );
  const [hasEnteredFullscreen, setHasEnteredFullscreen] = useState(false);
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

  const enterFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      }
      enteredFullscreenRef.current = true;
      setHasEnteredFullscreen(true);
      setIsFullscreen(true);
    } catch {
      // Browser may block fullscreen if not triggered by direct user gesture
    }
  }, []);

  const exitFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      // ignore
    }
  }, []);

  // Automatically exit fullscreen when session ends
  useEffect(() => {
    if (sessionStatus === 'ended') {
      awayStartRef.current = null;
      setIsAway(false);
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
    }
  }, [sessionStatus]);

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
      const nowFullscreen = Boolean(document.fullscreenElement);
      setIsFullscreen(nowFullscreen);

      if (nowFullscreen) {
        enteredFullscreenRef.current = true;
        setHasEnteredFullscreen(true);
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
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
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
    notice,
    dismissNotice,
    enterFullscreen,
    exitFullscreen,
  };
}
