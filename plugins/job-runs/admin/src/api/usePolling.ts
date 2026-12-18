import { useEffect, useRef } from 'react';

/** How often the detail pages refresh (v0.4.1 wireframe, owner 2026-12-02). */
export const POLL_INTERVAL_MS = 5_000;

const visible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';

/**
 * Calls `onTick` every `intervalMs` while `enabled` and the page is visible (UI-022, UI-036). It
 * pauses while the page is hidden (another tab, minimised) and ticks once when it's visible again,
 * so what's shown is current at once. Stops when the page unmounts.
 */
export const usePolling = (onTick: () => void, enabled: boolean, intervalMs = POLL_INTERVAL_MS) => {
  const tick = useRef(onTick);
  useEffect(() => {
    tick.current = onTick;
  }, [onTick]);

  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const start = () => {
      timer ??= setInterval(() => tick.current(), intervalMs);
    };
    const stop = () => {
      clearInterval(timer);
      timer = undefined;
    };
    const onVisibility = () => {
      if (visible()) {
        tick.current();
        start();
      } else {
        stop();
      }
    };
    if (visible()) start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [enabled, intervalMs]);
};
