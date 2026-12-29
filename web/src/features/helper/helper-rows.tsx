// A row to open under an answer: a session with its state, an action item, a page. The helper's
// panel and the Master page show what their tools found the same way.
import type { HelperRow, HelperSessionState } from '@shared/types';
import { Line, lineClass } from '@/components/line';
import { type Shape, StateShape } from '@/components/state-shape';
import { ago } from '@/lib/format';
import { HELPER_STATE, HELPER_TEXT } from '@/lib/glossary-helper';

const SHAPE: Record<HelperSessionState, Shape> = {
  running: 'working',
  'needs-you': 'waiting',
  sleeping: 'asleep',
  ended: 'asleep',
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
  // Running and sleeping are the mark's to say; what waits says so.
  const second = [state === 'needs-you' ? HELPER_STATE[state] : null, row.detail]
    .filter(Boolean)
    .join(' · ');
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
        className={lineClass({ two: second !== '' })}
      >
        <Line
          mark={state && <StateShape shape={SHAPE[state]} label={HELPER_STATE[state]} />}
          facts={row.at ? ago(row.at, now) : null}
          second={second || null}
          tone={state === 'needs-you' ? 'waiting' : 'plain'}
        >
          {row.ticket && !row.title.startsWith(row.ticket) && `${row.ticket} `}
          {row.title}
        </Line>
        {row.match && (
          <span className="col-start-2 col-end-4 line-clamp-2 text-muted-foreground text-xs">
            {row.match}
          </span>
        )}
      </a>
    </li>
  );
}
