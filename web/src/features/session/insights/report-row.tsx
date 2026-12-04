import type { Report } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useState } from 'react';
import { reportQuery } from '@/api/page-queries';
import { useNow } from '@/hooks/use-now';
import { loadMarkdown } from '@/lazy';
import { stamp } from '@/lib/format';
import { Chips, RowError, RowLoading } from './parts';

const Markdown = lazy(loadMarkdown);

const label = (report: Report, now: number, latest: boolean) =>
  latest ? `Latest, ${stamp(report.at, now)}` : stamp(report.at, now);

/**
 * The session's last report as Markdown, and the ones before it behind a
 * switcher: what it told the owner at the end of each turn.
 */
export function ReportBody({ sessionId }: { sessionId: string }) {
  const now = useNow();
  const { data, error, refetch } = useQuery(reportQuery(sessionId));
  const [chosen, setChosen] = useState('0');
  if (!data) {
    return error ? (
      <RowError what="the report" error={error} onRetry={() => void refetch()} />
    ) : (
      <RowLoading lines={5} label="Loading the report" />
    );
  }
  const reports = data.report ? [data.report, ...data.previous] : data.previous;
  if (reports.length === 0) {
    return (
      <p className="text-muted-foreground">
        {data.state === 'indexing'
          ? 'Still reading the transcript; the report shows once it is read.'
          : 'No report yet: the session has not ended a turn with a longer reply.'}
      </p>
    );
  }
  const index = Math.min(Number(chosen) || 0, reports.length - 1);
  const report = reports[index] ?? reports[0];
  if (!report) return null;
  return (
    <div className="grid gap-3">
      {reports.length > 1 && (
        <Chips
          label="Which report"
          value={String(index)}
          options={reports.map((r, i) => ({
            value: String(i),
            label: label(r, now, i === 0 && data.report !== null),
          }))}
          onChange={setChosen}
        />
      )}
      <p className="text-muted-foreground text-xs">
        Written {stamp(report.at, now)}
        {report.turnAt && stamp(report.turnAt, now) !== stamp(report.at, now)
          ? `, at the end of a turn that began ${stamp(report.turnAt, now)}`
          : ''}
        {report.clipped ? '. Cut at 20,000 characters.' : ''}
      </p>
      <Suspense fallback={<RowLoading lines={5} label="Setting the report" />}>
        <Markdown key={report.at} text={report.text} />
      </Suspense>
    </div>
  );
}
