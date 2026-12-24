// What the appearance and terminal settings produce, beside them: a pane of glass with a chosen
// row, a button and a link (accent, glass, density and text size show at once), and a terminal's
// colours, font and cursor drawn as text. Both are pictures: nothing in them takes the focus.
import '../terminal/terminal.css';
import type { AppSettings } from '@shared/types';
import { LayoutGrid, ListChecks, SquareTerminal } from 'lucide-react';
import { SETTINGS, TERMINAL_SAMPLE } from '@/lib/glossary-settings';
import { terminalOptions } from '@/lib/terminal-settings';
import { cn } from '@/lib/utils';

/** Of SETTINGS.previewRows, as the column draws them: Sessions, To do, Everything. */
const ROW_ICONS = [SquareTerminal, ListChecks, LayoutGrid] as const;

/**
 * Beside the group's title on a wide screen, its two parts side by side, so it adds little height
 * over the settings; on a narrower one the page itself is the preview.
 */
export function AppearancePreview() {
  return (
    <figure className="hidden gap-1.5 lg:grid lg:w-104">
      <figcaption className="font-medium text-muted-foreground text-xs">
        {SETTINGS.preview}
      </figcaption>
      <div
        aria-hidden="true"
        className="glass grid grid-cols-2 items-center gap-3 rounded-2xl p-2.5"
      >
        <ul className="grid gap-0.5">
          {SETTINGS.previewRows.map((row, i) => {
            const Icon = ROW_ICONS[i] ?? LayoutGrid;
            return (
              <li
                key={row}
                className={cn(
                  'flex h-8 items-center gap-2 rounded-full px-2.5 text-sm',
                  i === 0 ? 'bg-tint font-medium text-tint-ink' : 'text-glass-ink',
                )}
              >
                <Icon className="size-4" />
                {row}
              </li>
            );
          })}
        </ul>
        <div className="grid gap-2 px-1">
          <p className="text-glass-ink-soft text-xs">{SETTINGS.previewText}</p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className="inline-flex h-8 items-center rounded-full bg-primary px-3.5 font-semibold text-primary-foreground text-sm">
              {SETTINGS.previewButton}
            </span>
            <span className="text-link text-sm underline underline-offset-2">
              {SETTINGS.previewLink}
            </span>
          </div>
        </div>
      </div>
    </figure>
  );
}

export function TerminalPreview({ settings }: { settings: AppSettings }) {
  const look = terminalOptions(settings, false);
  const s = TERMINAL_SAMPLE;
  return (
    <figure className="grid gap-1.5 lg:w-64">
      <figcaption className="font-medium text-muted-foreground text-xs">
        {SETTINGS.terminalPreview}
      </figcaption>
      <div
        aria-hidden="true"
        className="terminal-sample rounded-xl border px-3 py-2.5"
        style={{
          fontFamily: look.fontFamily,
          fontSize: `${look.fontSize}px`,
          lineHeight: look.lineHeight,
        }}
      >
        <div>
          <span data-ink="blue">{s.prompt}</span> <span data-ink="dim">$</span> {s.command}
        </div>
        <div data-ink="green">{s.pass}</div>
        <div data-ink="red">{s.fail}</div>
        <div>
          {'  '}
          <span data-ink="cyan">{s.file}</span>
        </div>
        <div data-ink="yellow">● {s.waiting}</div>
        <div>
          <span data-ink="dim">❯</span>{' '}
          <span data-cursor={look.cursorStyle} data-blink={look.cursorBlink} />
        </div>
      </div>
    </figure>
  );
}
