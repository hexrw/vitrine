// The sheets the shell draws on a phone (the sidebar's, the bottom bar's More), loaded once a
// phone first needs them. The stock sidebar imports `@/components/ui/sheet`; vite.config.ts
// points that one import here, and the bar imports this module itself, so the dialog code stays
// out of the first load on every screen and comes in just after the first paint on a phone.
// Everything else imports the stock sheet itself.
import { type ComponentProps, lazy, Suspense, useEffect, useState } from 'react';
import type * as Stock from './ui/sheet';

type StockModule = typeof Stock;

/** The stock module once loaded: the parts inside the sheet render it directly from then on. */
let stock: StockModule | null = null;

const load = () =>
  import('./ui/sheet').then((m) => {
    stock = m;
    return m;
  });

// The only part that may wait for the code (once, when opened before it arrived); the parts
// inside it render after it, when the module is there.
const LazySheet = lazy(() => load().then((m) => ({ default: m.Sheet })));

/**
 * Renders nothing until first opened, then the stock sheet (and keeps it, so it can animate
 * closed). Opened once the code is here, it renders the stock sheet at once; opened before,
 * it waits for the code that one time.
 */
export function Sheet(props: ComponentProps<typeof Stock.Sheet>) {
  const [mode, setMode] = useState<'direct' | 'lazy' | null>(null);
  if (props.open && mode === null) setMode(stock ? 'direct' : 'lazy');
  // Mounted only on a phone: fetch the sheet once the page has painted, before it is opened.
  useEffect(() => {
    const id = window.setTimeout(() => void load(), 300);
    return () => window.clearTimeout(id);
  }, []);
  const Direct = mode === 'direct' ? stock?.Sheet : undefined;
  if (Direct) return <Direct {...props} />;
  if (mode === null) return null;
  return (
    <Suspense fallback={null}>
      <LazySheet {...props} />
    </Suspense>
  );
}

// Rendered only inside the sheet, so the stock module is there.
export function SheetContent(props: ComponentProps<typeof Stock.SheetContent>) {
  const Part = stock?.SheetContent;
  return Part ? <Part {...props} /> : null;
}

export function SheetHeader(props: ComponentProps<typeof Stock.SheetHeader>) {
  const Part = stock?.SheetHeader;
  return Part ? <Part {...props} /> : null;
}

export function SheetTitle(props: ComponentProps<typeof Stock.SheetTitle>) {
  const Part = stock?.SheetTitle;
  return Part ? <Part {...props} /> : null;
}

export function SheetDescription(props: ComponentProps<typeof Stock.SheetDescription>) {
  const Part = stock?.SheetDescription;
  return Part ? <Part {...props} /> : null;
}
