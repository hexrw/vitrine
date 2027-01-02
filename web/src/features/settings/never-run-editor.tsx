// The never-run list on the Settings page (docs/chat.md, "The never-run list"): a command per line,
// saved as a whole, and a field that says whether a command would be refused and by which line, by
// the very function the hook uses (src/shared/never-run.ts). What is tried is the text as it stands,
// so that a line can be tried before it is saved. Stock controls.
import { neverRunFound, neverRunProblem } from '@shared/never-run';
import { NEVER_RUN, NEVER_RUN_MAX } from '@shared/never-run-list';
import type { NeverRunResponse } from '@shared/types';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from '@/api/client';
import { StateShape } from '@/components/state-shape';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { SETTINGS } from '@/lib/glossary-settings';

const WORDS = SETTINGS.neverRun;

const neverRunQuery = queryOptions({
  queryKey: ['never-run'],
  queryFn: ({ signal }) => api<NeverRunResponse>('/api/never-run', { signal }),
});

const linesOf = (text: string): string[] => [
  ...new Set(
    text
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean),
  ),
];

export function NeverRunEditor({
  id,
  lines: saved,
  onSave,
}: {
  id: string;
  lines: readonly string[];
  onSave: (lines: string[]) => void;
}) {
  const kept = saved.join('\n');
  const [text, setText] = useState(kept);
  const [tried, setTried] = useState('');
  // Changed elsewhere, or put back to the default: what is written here follows.
  useEffect(() => setText(kept), [kept]);
  const { data } = useQuery(neverRunQuery);
  const lines = linesOf(text);
  const problems = lines.flatMap((line) => {
    const why = neverRunProblem(line);
    return why ? [`${line}: ${why}`] : [];
  });
  if (lines.length > NEVER_RUN_MAX) problems.push(SETTINGS.wordsFull(NEVER_RUN_MAX));
  const home = data?.home ?? '/home/me';
  const found = tried.trim() ? neverRunFound(tried, lines, { home, cwd: `${home}/project` }) : null;
  return (
    <div className="grid w-full gap-3" data-never-run="">
      {data?.hooked === false && saved.length > 0 && (
        <p role="note" className="text-waiting-ink text-xs">
          {WORDS.notHooked}
        </p>
      )}
      <div className="grid gap-1.5">
        <p id={`${id}-hint`} className="text-muted-foreground text-xs">
          {WORDS.hint}
        </p>
        <Textarea
          id={id}
          value={text}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          aria-label={WORDS.lines}
          aria-describedby={`${id}-hint`}
          aria-invalid={problems.length > 0}
          onChange={(event) => setText(event.target.value)}
          className="max-h-72 font-mono text-xs"
        />
        {problems.map((problem) => (
          <p key={problem} role="alert" className="break-words text-destructive text-xs">
            {problem}
          </p>
        ))}
        {lines.length === 0 && <p className="text-waiting-ink text-xs">{WORDS.empty}</p>}
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            disabled={lines.join('\n') === kept || problems.length > 0}
            className="pointer-coarse:h-11"
            onClick={() => onSave(lines)}
          >
            {WORDS.save}
          </Button>
          {lines.join('\n') !== NEVER_RUN.join('\n') && (
            <Button
              size="sm"
              variant="ghost"
              className="pointer-coarse:h-11"
              onClick={() => setText(NEVER_RUN.join('\n'))}
            >
              {WORDS.defaults}
            </Button>
          )}
        </div>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-try`} className="font-medium text-sm">
          {WORDS.try}
        </Label>
        <Input
          id={`${id}-try`}
          value={tried}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          placeholder={WORDS.tryPlaceholder}
          aria-describedby={`${id}-verdict`}
          onChange={(event) => setTried(event.target.value)}
          className="font-mono text-xs pointer-coarse:h-11"
        />
        <p
          id={`${id}-verdict`}
          role="status"
          data-never-run-verdict={tried.trim() ? (found ? 'refused' : 'passes') : 'none'}
          className="flex min-w-0 items-center gap-1.5 text-muted-foreground text-xs"
        >
          {tried.trim() ? (
            <>
              <StateShape shape={found ? 'failed' : 'done'} className="shrink-0" />
              <span className="min-w-0 break-words">
                {found ? WORDS.caught(found.line) : WORDS.passes}
              </span>
            </>
          ) : (
            WORDS.tryNote
          )}
        </p>
      </div>
    </div>
  );
}
