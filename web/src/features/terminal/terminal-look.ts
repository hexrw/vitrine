import { useQuery } from '@tanstack/react-query';
import type { Terminal } from '@xterm/xterm';
import { type RefObject, useEffect, useRef } from 'react';
import { settingsQuery } from '@/api/queries';
import {
  minimumContrast,
  type TerminalLook,
  terminalDark,
  terminalOptions,
} from '@/lib/terminal-settings';

const PHONE = '(max-width: 40rem)';

/** The contrast xterm keeps now: the terminal theme's own darkness, else the app's. */
export function contrastNow(): number {
  const root = document.documentElement;
  return minimumContrast(
    terminalDark(root.getAttribute('data-term-theme'), root.classList.contains('dark')),
  );
}

/**
 * The owner's terminal settings for one terminal: the options to make it with (the ref), and
 * every change applied to it while it is open, without a reload and without losing what it
 * shows; `refit` runs after a change of size (font, line height).
 */
export function useTerminalLook(
  termRef: RefObject<Terminal | null>,
  refit: () => void,
): RefObject<TerminalLook> {
  const settings = useQuery(settingsQuery).data?.settings;
  const look = terminalOptions(settings, window.matchMedia(PHONE).matches);
  const word = JSON.stringify(look);
  const lookRef = useRef(look);
  const refitRef = useRef(refit);
  useEffect(() => {
    refitRef.current = refit;
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: `word` is the look; the refs are refs
  useEffect(() => {
    const next = JSON.parse(word) as TerminalLook;
    lookRef.current = next;
    const term = termRef.current;
    if (!term) return;
    let resized = false;
    for (const key of Object.keys(next) as (keyof TerminalLook)[]) {
      if (term.options[key] === next[key]) continue;
      Object.assign(term.options, { [key]: next[key] });
      if (key === 'fontFamily' || key === 'fontSize' || key === 'lineHeight') resized = true;
    }
    if (resized) refitRef.current();
  }, [word]);
  return lookRef;
}
