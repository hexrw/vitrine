import type { Theme } from '@shared/types';
import { useEffect } from 'react';
import { resolveTheme } from '@/lib/app';

const KEY = 'vitrine.theme';
const SYSTEM_DARK = '(prefers-color-scheme: dark)';
const BAR = { light: '#f2f2f7', dark: '#000000' } as const;

/** The theme last applied on this browser: what index.html paints before the settings arrive. */
export function storedTheme(): Theme {
  try {
    const value = localStorage.getItem(KEY);
    return value === 'light' || value === 'dark' ? value : 'system';
  } catch {
    return 'system';
  }
}

function apply(theme: Theme) {
  const scheme = resolveTheme(theme, window.matchMedia(SYSTEM_DARK).matches);
  const root = document.documentElement;
  root.classList.toggle('dark', scheme === 'dark');
  // The window's bar takes the page's colour; the meta tags follow the system until a theme is forced.
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const own = meta.media.includes('dark') ? BAR.dark : BAR.light;
    meta.content = theme === 'system' ? own : BAR[scheme];
  }
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    // A private window may refuse; the theme still applies to this page.
  }
}

/** Shows the owner's theme, and follows the system while the theme is "system". */
export function useTheme(theme: Theme | undefined): void {
  useEffect(() => {
    if (!theme) return;
    apply(theme);
    if (theme !== 'system') return;
    const media = window.matchMedia(SYSTEM_DARK);
    const onChange = () => apply('system');
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [theme]);
}
