import type { ActivityResponse, LinkedPullRequest, TimelineEntry } from '@shared/types';
import { type ReactNode, useState } from 'react';
import { OutLink } from '@/components/out-link';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useNow } from '@/hooks/use-now';
import { isHttpUrl } from '@/lib/files';
import { stamp } from '@/lib/format';
import { KIND_LABEL } from '@/lib/kinds';
import { duration } from '@/lib/timeline';
import { modelName } from '@/lib/usage';
import { cn } from '@/lib/utils';
import { PullRequestLine } from './insights/links-row';
import { TimelineStrip } from './timeline-strip';

const CAP = 30;

/** The first rows of a long list, and a button for the rest. */
function Capped<T>({
  list,
  render,
  className,
}: {
  list: readonly T[];
  render: (item: T, index: number) => ReactNode;
  className?: string;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? list : list.slice(0, CAP);
  return (
    <>
      <ul className={cn('grid divide-y', className)}>{shown.map(render)}</ul>
      {list.length > CAP && (
        <Button variant="ghost" size="sm" className="mt-2" onClick={() => setAll((a) => !a)}>
          {all ? 'Show fewer' : `Show all ${list.length}`}
        </Button>
      )}
    </>
  );
}

const ROW = 'flex min-w-0 items-baseline gap-3 py-1.5 text-sm';
const WHEN = 'w-28 shrink-0 text-muted-foreground text-xs tabular-nums';

const STATUS_CLASS = {
  passed: 'text-[#1c6b33] dark:text-[#7ee2a0]',
  failed: 'text-destructive',
  unknown: 'text-muted-foreground',
} as const;

function entryLine(entry: TimelineEntry): { what: string; text: string } {
  switch (entry.kind) {
    case 'prompt':
      return { what: 'You asked', text: entry.text ?? '' };
    case 'commit':
      return { what: 'Commit', text: entry.text ?? entry.ref ?? '' };
    case 'pr':
      return { what: 'Pull request', text: entry.text ?? entry.ref ?? '' };
    case 'subagent':
      return { what: 'Subagent', text: entry.text ?? '' };
    case 'idle':
      return { what: 'Pause', text: entry.durationMs ? duration(entry.durationMs) : '' };
    case 'item':
      return { what: entry.itemKind ? KIND_LABEL[entry.itemKind] : 'Item', text: entry.text ?? '' };
    default:
      return {
        what: `${entry.kind[0]?.toUpperCase()}${entry.kind.slice(1)}${entry.status && entry.status !== 'unknown' ? ` ${entry.status}` : ''}`,
        text: entry.text ?? '',
      };
  }
}

function Figure({ value, label }: { value: ReactNode; label: string }) {
  return (
    // The term comes first, as a list of terms needs; the figure shows above it.
    <div className="flex min-w-0 flex-col-reverse">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="whitespace-nowrap font-semibold text-[1.0625rem] tabular-nums leading-6">
        {value}
      </dd>
    </div>
  );
}

/**
 * Everything the transcript shows: its figures and a small timeline, then by kind the
 * timeline, commits, pull requests (the session's own list, as the rest of the page counts
 * them), checks, files and links. Lists start with their first rows.
 */
export function ActivityPanel({
  activity,
  pullRequests,
}: {
  activity: ActivityResponse;
  pullRequests: readonly LinkedPullRequest[];
}) {
  const now = useNow();
  const facts = activity.facts;
  const tabs = [
    { id: 'timeline', label: 'Timeline', n: activity.timeline.length },
    { id: 'commits', label: 'Commits', n: activity.commits.length },
    { id: 'prs', label: 'Pull requests', n: pullRequests.length },
    { id: 'checks', label: 'Checks', n: activity.checks.length },
    { id: 'files', label: 'Files', n: activity.filesTotal },
    { id: 'links', label: 'Links', n: activity.links.length },
  ].filter((t) => t.n > 0);
  const first = tabs[0];
  if (!first) return <p className="text-muted-foreground">Nothing in the transcript yet.</p>;

  return (
    <div className="grid gap-4">
      {facts && (
        <dl className="grid max-w-xl grid-cols-4 gap-3">
          <Figure value={activity.commits.length} label="commits" />
          <Figure value={activity.filesTotal} label="files" />
          <Figure value={facts.prompts} label="prompts" />
          <Figure value={duration(facts.activeMs)} label="active" />
        </dl>
      )}
      <TimelineStrip activity={activity} />
      {facts && (
        <p className="text-muted-foreground text-sm">
          {[
            facts.model ? modelName(facts.model) : null,
            `${facts.toolCalls} tool calls`,
            facts.subagents > 0 ? `${facts.subagents} subagents` : null,
            `${duration(facts.workMs)} of work`,
            activity.state === 'indexing'
              ? `still reading the transcript (${Math.round((activity.progress.bytesRead / Math.max(1, activity.progress.bytesTotal)) * 100)}%)`
              : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}
      <Tabs defaultValue={first.id}>
        <TabsList className="h-auto flex-wrap justify-start bg-fill">
          {tabs.map((t) => (
            <TabsTrigger key={t.id} value={t.id} className="gap-1.5 px-3">
              {t.label}
              <span className="text-muted-foreground tabular-nums">{t.n}</span>
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="timeline" className="mt-2">
          {activity.timelineOmitted > 0 && (
            <p className="mb-1 text-muted-foreground text-xs">
              {activity.timelineOmitted} events in the middle are left out.
            </p>
          )}
          <Capped
            list={[...activity.timeline].reverse()}
            render={(entry, i) => {
              const line = entryLine(entry);
              return (
                <li key={i} className={ROW}>
                  <span className={WHEN}>{stamp(entry.at, now)}</span>
                  <span
                    className={cn(
                      'w-28 shrink-0 text-xs',
                      entry.kind === 'prompt' ? 'font-medium text-link' : 'text-muted-foreground',
                      entry.status && STATUS_CLASS[entry.status],
                    )}
                  >
                    {line.what}
                    {entry.runs > 1 && ` ×${entry.runs}`}
                  </span>
                  <span
                    className={cn(
                      'min-w-0 flex-1 truncate',
                      entry.bySubagent && 'text-muted-foreground',
                    )}
                  >
                    {line.text}
                  </span>
                </li>
              );
            }}
          />
        </TabsContent>
        <TabsContent value="commits" className="mt-2">
          <Capped
            list={[...activity.commits].reverse()}
            render={(c, i) => (
              <li key={`${c.sha}-${i}`} className={ROW}>
                <span className={WHEN}>{stamp(c.at, now)}</span>
                <code className="w-20 shrink-0 font-mono text-muted-foreground text-xs">
                  {c.sha?.slice(0, 9) ?? '–'}
                </code>
                <span className="min-w-0 flex-1 truncate">{c.subject ?? 'No subject'}</span>
              </li>
            )}
          />
        </TabsContent>
        <TabsContent value="prs" className="mt-2">
          <Capped list={pullRequests} render={(pr) => <PullRequestLine key={pr.id} pr={pr} />} />
        </TabsContent>
        <TabsContent value="checks" className="mt-2">
          <Capped
            list={[...activity.checks].reverse()}
            render={(check, i) => (
              <li key={i} className={ROW}>
                <span className={WHEN}>{stamp(check.lastAt, now)}</span>
                <span className={cn('w-28 shrink-0 text-xs', STATUS_CLASS[check.status])}>
                  {check.status === 'unknown' ? check.kind : `${check.kind} ${check.status}`}
                  {check.runs > 1 && ` ×${check.runs}`}
                </span>
                <code className="min-w-0 flex-1 truncate font-mono text-xs">{check.command}</code>
                {(check.passed !== null || check.failed !== null) && (
                  <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
                    {check.passed ?? 0} passed{check.failed ? `, ${check.failed} failed` : ''}
                  </span>
                )}
              </li>
            )}
          />
        </TabsContent>
        <TabsContent value="files" className="mt-2">
          {activity.filesTotal > activity.files.length && (
            <p className="mb-1 text-muted-foreground text-xs">
              The {activity.files.length} most edited of {activity.filesTotal}.
            </p>
          )}
          <Capped
            list={activity.files}
            render={(f) => (
              <li key={f.path} className={ROW}>
                <code className="min-w-0 flex-1 truncate font-mono text-xs">{f.path}</code>
                <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
                  {f.created ? 'created, ' : ''}
                  {f.edits} {f.edits === 1 ? 'edit' : 'edits'}
                </span>
              </li>
            )}
          />
        </TabsContent>
        <TabsContent value="links" className="mt-2">
          <Capped
            list={activity.links}
            render={(link) => (
              <li key={link.url} className={ROW}>
                {isHttpUrl(link.url) ? (
                  <OutLink
                    url={link.url}
                    className="flex min-w-0 flex-1 gap-1"
                    linkClassName="no-underline hover:underline"
                  >
                    <span className="truncate">{link.url}</span>
                  </OutLink>
                ) : (
                  <span className="min-w-0 flex-1 truncate">{link.url}</span>
                )}
                <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
                  {link.mentions} {link.mentions === 1 ? 'mention' : 'mentions'}
                </span>
              </li>
            )}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
