import { useEffect, useRef, useState } from 'react';

export type TickFlashDirection = 'up' | 'down' | null;

/**
 * Lightweight 220ms luminance pulse hook for live numeric ticks.
 * Emits 'up' | 'down' | null with a monotonically bumping key so CSS keyframes
 * re-trigger cleanly on consecutive ticks in the same direction, with zero layout shift.
 */
export function useTickFlash(value: number | null | undefined): {
  direction: TickFlashDirection;
  flashClassName: string;
  pulseKey: number;
} {
  const prevRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const [state, setState] = useState<{ direction: TickFlashDirection; pulseKey: number }>({
    direction: null,
    pulseKey: 0,
  });

  useEffect(() => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value === 0) {
      return;
    }

    const prev = prevRef.current;
    prevRef.current = value;

    if (prev === null || prev === value) {
      return;
    }

    const direction: TickFlashDirection = value > prev ? 'up' : 'down';
    setState((curr) => ({ direction, pulseKey: curr.pulseKey + 1 }));

    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setState((curr) => (curr.direction === null ? curr : { direction: null, pulseKey: curr.pulseKey }));
    }, 240);
  }, [value]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const flashClassName =
    state.direction === 'up'
      ? 'tick-flash-up'
      : state.direction === 'down'
        ? 'tick-flash-down'
        : '';

  return {
    direction: state.direction,
    flashClassName,
    pulseKey: state.pulseKey,
  };
}
