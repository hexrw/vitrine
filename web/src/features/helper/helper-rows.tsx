// A row to open under an answer: a session with its state, an action item, a page. The helper's
// panel and the Master page show what their tools found the same way.
import type { HelperRow, HelperSessionState, SessionStatus } from '@shared/types';
import { StatusDot } from '@/components/status-dot';
import { ago } from '@/lib/format';
import { HELPER_STATE, HELPER_TEXT } from '@/lib/glossary-helper';

const DOT: Record<HelperSessionState, SessionStatus> = {
  running: 'busy',
  'needs-you': 'waiting',
  sleeping: 'ended',
  ended: 'ended',
};

export function RowLink({
  row,
  now,
  go,
}: {
  row: HelperRow;
  now: number;
  go: (path: string) => void;
}) {
  const state = row.state ?? null;
  return (
    <li>
      <a
        href={row.path}
        data-helper-row=""
        aria-label={HELPER_TEXT.openRow(row.title)}
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
          event.preventDefault();
          go(row.path);
        }}
        className="flex items-start gap-2.5 bg-card px-3 py-2 outline-none hover:bg-tint/60 focus-visible:bg-tint focus-visible:text-tint-ink"
      >
        {state && <StatusDot status={DOT[state]} className="mt-1.5" />}
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">
            {row.ticket && !row.title.startsWith(row.ticket) && (
              <span className="mr-1 font-semibold">{row.ticket}</span>
            )}
            {row.title}
          </span>
          <span className="block truncate text-muted-foreground text-xs">
            {[state ? HELPER_STATE[state] : null, row.detail, row.at ? ago(row.at, now) : null]
              .filter(Boolean)
              .join(' · ')}
          </span>
          {row.match && (
            <span className="mt-0.5 line-clamp-2 block text-muted-foreground text-xs">
              {row.match}
            </span>
          )}
        </span>
      </a>
    </li>
  );
}
