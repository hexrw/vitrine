// The key row on a phone's terminal (docs/web.md, "On a phone"; lib/phone-keys.ts): Esc, Tab, a
// sticky Ctrl, the four arrows, Enter and "more", over the on-screen keyboard, and the sheet of the
// other keys behind "more", with Fit to this phone on a paired device. The Terminal view sends what
// each key gives; this only draws them, keeps the focus (and so the keyboard) in the terminal, and
// repeats a held arrow.
import { useEffect, useRef, useState } from 'react';
import { SheetEntries, SheetMenu } from '@/components/sheet-menu';
import { Button } from '@/components/ui/button';
import { KEY_ROW, PHONE_FIT } from '@/lib/glossary-terminal';
import type { FitState } from '@/lib/phone-fit';
import {
  keyboardInset,
  REPEAT_DELAY,
  REPEAT_EVERY,
  ROW_KEYS,
  type RowEntry,
  type RowKey,
  SHEET_KEYS,
  type SheetId,
  sheetEntries,
} from '@/lib/phone-keys';

/** How far the on-screen keyboard covers the page from below, as the visual viewport says. */
function useKeyboardInset(): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const check = () =>
      setInset(
        keyboardInset(
          document.documentElement.clientHeight,
          view.height * view.scale,
          view.offsetTop,
        ),
      );
    check();
    view.addEventListener('resize', check);
    view.addEventListener('scroll', check);
    return () => {
      view.removeEventListener('resize', check);
      view.removeEventListener('scroll', check);
    };
  }, []);
  return inset;
}

const BY_ID = new Map<RowKey, RowEntry>([...ROW_KEYS, ...SHEET_KEYS].map((e) => [e.id, e]));

/** One key: a tap sends it once; a held arrow sends it again and again until let go. */
function KeyButton({
  entry,
  pressed,
  onPress,
}: {
  entry: RowEntry;
  pressed?: boolean;
  onPress: () => void;
}) {
  const timer = useRef<number | null>(null);
  /** The hold already sent: the click that ends it sends nothing more. */
  const held = useRef(false);
  const stop = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  // Let go of a hold still running when the key goes (the row hidden mid-press).
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );
  return (
    <Button
      type="button"
      variant={pressed ? 'default' : 'secondary'}
      size="sm"
      data-key={entry.id}
      aria-label={entry.name}
      aria-pressed={pressed}
      className="min-h-11 min-w-10 shrink-0 px-1 font-mono text-[0.8125rem]"
      // The focus stays in the terminal, so the keyboard stays up.
      onMouseDown={(event) => event.preventDefault()}
      onPointerDown={(event) => {
        event.preventDefault();
        if (!entry.repeats) return;
        held.current = false;
        stop();
        const tick = () => {
          held.current = true;
          onPress();
          timer.current = window.setTimeout(tick, REPEAT_EVERY);
        };
        timer.current = window.setTimeout(tick, REPEAT_DELAY);
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onPointerLeave={stop}
      onClick={() => {
        if (held.current) {
          held.current = false;
          return;
        }
        onPress();
      }}
    >
      {entry.label}
    </Button>
  );
}

export function KeyRow({
  ctrl,
  onKey,
  onCtrl,
  onPaste,
  fit,
  onFit,
}: {
  /** The sticky Ctrl is on. */
  ctrl: boolean;
  /** A key that sends (lib/phone-keys.ts rowKeyBytes). */
  onKey: (entry: RowEntry) => void;
  onCtrl: () => void;
  /** Paste, in the tap: the browser gives the clipboard only then. */
  onPaste: () => void;
  /** Fit to this phone as it stands, on a paired device; null elsewhere. */
  fit: FitState | null;
  onFit: () => void;
}) {
  const [more, setMore] = useState(false);
  const inset = useKeyboardInset();
  const run = (id: SheetId) => {
    if (id === 'fitPhone') onFit();
    else if (id === 'paste') onPaste();
    else {
      const entry = BY_ID.get(id);
      if (entry) onKey(entry);
    }
  };
  return (
    <div data-key-row-box="" style={inset > 0 ? { marginBottom: inset } : undefined}>
      {fit?.fitted && (
        <p data-fitted-line="" className="px-3 pt-1 text-muted-foreground text-xs">
          {PHONE_FIT.fitted}
        </p>
      )}
      <div
        role="toolbar"
        aria-label={KEY_ROW.row}
        data-key-row=""
        className="flex gap-1 overflow-x-auto px-1.5 py-1.5"
      >
        {ROW_KEYS.map((entry) => {
          const does = entry.does;
          if ('row' in does && does.row === 'ctrl') {
            return <KeyButton key={entry.id} entry={entry} pressed={ctrl} onPress={onCtrl} />;
          }
          if ('row' in does && does.row === 'more') {
            return <KeyButton key={entry.id} entry={entry} onPress={() => setMore(true)} />;
          }
          return <KeyButton key={entry.id} entry={entry} onPress={() => onKey(entry)} />;
        })}
      </div>
      <SheetMenu open={more} onOpenChange={setMore} label={KEY_ROW.moreTitle}>
        <SheetEntries<SheetId> entries={sheetEntries(fit)} run={run} />
      </SheetMenu>
    </div>
  );
}
