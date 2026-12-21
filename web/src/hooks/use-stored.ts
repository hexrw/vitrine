import { useState } from 'react';

/** Reads a stored value; a private window or a full disk reads as nothing. */
export function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Writes a stored value; false when the browser would not keep it (a full disk, a private window). */
export function writeStored(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    // The choice still holds for this page.
    return false;
  }
}

/** A view preference kept in this browser: read once, written on every change. */
export function useStored<T>(
  key: string,
  parse: (raw: string | null) => T,
  serialize: (value: T) => string = String,
): [T, (next: T) => void] {
  const [value, setValue] = useState<T>(() => parse(readStored(key)));
  const set = (next: T) => {
    setValue(next);
    writeStored(key, serialize(next));
  };
  return [value, set];
}
