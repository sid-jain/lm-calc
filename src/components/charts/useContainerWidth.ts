import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { DEFAULT_CHART_WIDTH } from './chartScales';

// Width (CSS px) of the element the returned ref is attached to, kept current
// with a ResizeObserver. Starts at `fallback` so server rendering and the first
// client paint have a sensible layout; environments without ResizeObserver keep
// the fallback.
export function useContainerWidth<T extends HTMLElement>(
  fallback = DEFAULT_CHART_WIDTH,
): [RefObject<T>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = (w: number) => {
      if (w > 0) setWidth(w);
    };
    measure(el.getBoundingClientRect().width);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) measure(e.contentRect.width);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}
