import { useCallback, useEffect, useRef, useState } from 'react';

interface Options {
  /** localStorage key the width is remembered under. */
  storageKey: string;
  defaultWidth: number;
  minWidth: number;
  maxWidth: number;
  /** Which edge of the panel carries the drag handle. */
  edge: 'left' | 'right';
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function readStored(key: string): number | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

/**
 * Width of a side panel that the user can drag wider or narrower.
 * The width is kept in localStorage; double-click the handle to reset it.
 */
export function useResizableWidth({ storageKey, defaultWidth, minWidth, maxWidth, edge }: Options) {
  const [width, setWidth] = useState(() =>
    clamp(readStored(storageKey) ?? defaultWidth, minWidth, maxWidth),
  );
  const [dragging, setDragging] = useState(false);
  const widthRef = useRef(width);
  widthRef.current = width;
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => () => cleanupRef.current?.(), []);

  const store = useCallback(
    (value: number) => {
      try {
        window.localStorage.setItem(storageKey, String(Math.round(value)));
      } catch {
        /* storage unavailable: the width still applies for this session */
      }
    },
    [storageKey],
  );

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const startX = e.clientX;
      const startW = widthRef.current;
      // Leave room for the centre view however wide the window is.
      const limit = Math.max(minWidth, Math.min(maxWidth, Math.floor(window.innerWidth * 0.6)));
      const prevCursor = document.body.style.cursor;
      const prevSelect = document.body.style.userSelect;
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
      setDragging(true);

      let latest = startW;
      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX;
        latest = clamp(startW + (edge === 'right' ? dx : -dx), minWidth, limit);
        setWidth(latest);
      };
      const stop = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', stop);
        window.removeEventListener('pointercancel', stop);
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevSelect;
        cleanupRef.current = null;
        setDragging(false);
        if (latest !== startW) store(latest);
      };
      cleanupRef.current = stop;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', stop);
      window.addEventListener('pointercancel', stop);
    },
    [edge, minWidth, maxWidth, store],
  );

  const onDoubleClick = useCallback(() => {
    setWidth(defaultWidth);
    store(defaultWidth);
  }, [defaultWidth, store]);

  return { width, dragging, handleProps: { onPointerDown, onDoubleClick } };
}
