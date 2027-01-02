import type { SessionUsageResponse, UsageTotals } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { sessionUsageQuery } from '@/api/page-queries';
import { shortDay } from '@/lib/days';
import { duration } from '@/lib/timeline';
import { cacheShare, inputTokens, modelName, percent, tokens } from '@/lib/usage';
import { inksOf } from '../../usage/colours';
import { Key } from '../../usage/share-bar';
import { RowError, RowLoading } from './parts';

const NUM = 'px-3 py-2 text-right tabular-nums whitespace-nowrap';

function Totals({ usage }: { usage: SessionUsageResponse }) {
  const figure = (value: string, label: string) => (
    <div className="flex min-w-0 flex-col-reverse">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="font-semibold text-base tabular-nums leading-6">{value}</dd>
    </div>
  );
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
      {figure(duration(usage.workMs), 'working time')}
      {usage.agentMs !== undefined && figure(duration(usage.agentMs), 'including subagents')}
      {figure(String(usage.turns), usage.turns === 1 ? 'turn' : 'turns')}
      {figure(tokens(usage.total.output), 'tokens out')}
      {figure(tokens(inputTokens(usage.total)), 'tokens in')}
      {figure(percent(cacheShare(usage.total)), 'of input from the cache')}
      {figure(
        usage.total.replies.toLocaleString('en-US'),
        usage.total.replies === 1 ? 'reply' : 'replies',
      )}
    </dl>
  );
}

function ModelRow({ name, ink, t }: { name: string; ink: string; t: UsageTotals }) {
  return (
    <tr className="border-t">
      <th scope="row" className="py-2 pr-3 text-left font-semibold">
        <span className="flex items-center gap-2">
          <Key ink={ink} />
          {name}
        </span>
      </th>
      <td className={NUM}>{t.replies.toLocaleString('en-US')}</td>
      <td className={NUM} title={t.output.toLocaleString('en-US')}>
        {tokens(t.output)}
      </td>
      <td className={NUM} title={t.input.toLocaleString('en-US')}>
        {tokens(t.input)}
      </td>
      <td className={NUM} title={t.cacheRead.toLocaleString('en-US')}>
        {tokens(t.cacheRead)}
      </td>
      <td className={NUM} title={t.cacheWrite.toLocaleString('en-US')}>
        {tokens(t.cacheWrite)}
      </td>
      <td className={`${NUM} pr-0 text-muted-foreground`}>{percent(cacheShare(t))}</td>
    </tr>
  );
}

/** Output tokens per day as bars in one hue; the busiest day is the full width. */
function Days({ usage }: { usage: SessionUsageResponse }) {
  const days = usage.days.filter((d) => d.total.replies > 0 || d.workMs > 0);
  if (days.length < 2) return null;
  const max = Math.max(...days.map((d) => d.total.output), 1);
  return (
    <div>
      <h4 className="mb-2 text-muted-foreground text-xs">Tokens out per day</h4>
      <ul className="grid max-w-xl gap-1.5">
        {days.map((d) => (
          <li
            key={d.day}
            className="grid grid-cols-[5.5rem_minmax(0,1fr)_4.5rem] items-center gap-3 text-xs"
          >
            <span className="text-muted-foreground tabular-nums">{shortDay(d.day)}</span>
            <span className="h-2 rounded-full bg-fill">
              <span
                className="grow-across block h-full rounded-full bg-(--measure-tokens)"
                style={{ width: `${(d.total.output / max) * 100}%` }}
              />
            </span>
            <span className="text-right tabular-nums">{tokens(d.total.output)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Working time, turns and tokens by model with the cache split. Claude Code
 * records no prices Vitrine could trust, so there are none here.
 */
export function UsageBody({ sessionId }: { sessionId: string }) {
  const { data, error, refetch } = useQuery(sessionUsageQuery(sessionId));
  if (!data) {
    return error ? (
      <RowError what="the usage" error={error} onRetry={() => void refetch()} />
    ) : (
      <RowLoading lines={3} label="Loading the usage" />
    );
  }
  if (data.total.replies === 0) {
    return (
      <p className="text-muted-foreground">
        {data.state === 'missing'
          ? 'No transcript of this session on the Mac, so no usage.'
          : 'No replies counted yet.'}
      </p>
    );
  }
  const sub = data.bySubagents;
  // The colours the Usage page has for the same models.
  const ink = inksOf(
    'model',
    data.models.map((m) => m.model),
  );
  return (
    <div className="grid gap-5">
      <Totals usage={data} />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[34rem] max-w-4xl text-sm">
          <caption className="sr-only">Tokens by model</caption>
          <thead>
            <tr className="text-muted-foreground text-xs">
              <th scope="col" className="pb-1.5 text-left font-normal">
                Model
              </th>
              <th scope="col" className="px-3 pb-1.5 text-right font-normal">
                Replies
              </th>
              <th scope="col" className="px-3 pb-1.5 text-right font-normal">
                Out
              </th>
              <th scope="col" className="px-3 pb-1.5 text-right font-normal">
                In, fresh
              </th>
              <th scope="col" className="px-3 pb-1.5 text-right font-normal">
                Cache read
              </th>
              <th scope="col" className="px-3 pb-1.5 text-right font-normal">
                Cache written
              </th>
              <th scope="col" className="pb-1.5 pl-3 text-right font-normal">
                From cache
              </th>
            </tr>
          </thead>
          <tbody>
            {data.models.map((m) => (
              <ModelRow key={m.model} name={modelName(m.model)} ink={ink(m.model)} t={m} />
            ))}
          </tbody>
        </table>
      </div>
      {sub.replies > 0 && (
        <p className="text-muted-foreground text-sm">
          Subagents gave {sub.replies.toLocaleString('en-US')} of the{' '}
          {data.total.replies.toLocaleString('en-US')} replies and{' '}
          {percent(data.total.output > 0 ? sub.output / data.total.output : 0)} of the tokens out.
        </p>
      )}
      <Days usage={data} />
    </div>
  );
}
