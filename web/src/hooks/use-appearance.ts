import type { AppSettings } from '@shared/types';
import { useEffect } from 'react';
import { APPEARANCE_KEY, rootAttributes, START_KEY } from '@/lib/appearance';
import { writeStored } from './use-stored';

/**
 * Puts the appearance settings on <html> as the attributes app.css reads, and keeps a copy in
 * this browser for index.html to paint before the settings arrive next time. A change from any
 * tab reaches this one through the settings query (the server's change event).
 */
export function useAppearance(settings: AppSettings | undefined): void {
  const word = settings ? JSON.stringify(rootAttributes(settings)) : null;
  const start = settings?.startPage ?? 'sessions';
  useEffect(() => {
    if (word === null) return;
    const root = document.documentElement;
    for (const [name, value] of Object.entries(JSON.parse(word) as Record<string, string>)) {
      if (root.getAttribute(name) !== value) root.setAttribute(name, value);
    }
    writeStored(APPEARANCE_KEY, word);
    writeStored(START_KEY, start);
  }, [word, start]);
}
