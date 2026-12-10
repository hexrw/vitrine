import type { DataColumn, DataQueryResponse, DataRow } from '@shared/types';
import { useMutation } from '@tanstack/react-query';
import { Play } from 'lucide-react';
import { useId, useState } from 'react';
import { ApiError, api, jsonBody } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Kbd } from '@/components/ui/kbd';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { useStored } from '@/hooks/use-stored';
import { EXAMPLE_QUERIES, resultColumns } from '@/lib/data';
import { DataGrid, type GridColumn } from './data-grid';

const START = EXAMPLE_QUERIES[0]?.sql ?? 'SELECT 1';

/** A query result's column, typed by nothing: its values say what they are. */
const queryColumn = (name: string): DataColumn => ({
  name,
  type: '',
  notNull: false,
  primaryKey: 0,
  defaultValue: null,
  masked: false,
});

interface Ran {
  sql: string;
  answer: DataQueryResponse;
}

/** The answer as grid rows: values by each column's own id (names may repeat). */
function asGrid(answer: DataQueryResponse): { columns: GridColumn[]; rows: DataRow[] } {
  const ids = resultColumns(answer.columns);
  return {
    columns: ids.map((c) => ({ id: c.id, name: c.name, column: queryColumn(c.name) })),
    rows: answer.rows.map((values) => {
      const row: DataRow = {};
      ids.forEach((c, i) => {
        row[c.id] = values[i] ?? null;
      });
      return row;
    }),
  };
}

const TRUNCATED: Record<'rows' | 'size', string> = {
  rows: 'Stopped at the row limit',
  size: 'Stopped at the 2 MB answer limit',
};

/**
 * One SELECT, WITH or EXPLAIN statement against a read-only copy of the
 * connection: run with ⌘↵, the answer as a grid, an error as the server said
 * it. The last statement is kept in this browser.
 */
export function SqlPanel() {
  const id = useId();
  const [sql, setSql] = useStored('vitrine.data-sql', (raw) => raw ?? START);
  const [visibility, setVisibility] = useState<Record<string, boolean>>({});
  const run = useMutation({
    mutationFn: async (statement: string): Promise<Ran> => ({
      sql: statement,
      answer: await api<DataQueryResponse>('/api/data/query', {
        method: 'POST',
        body: jsonBody({ sql: statement }),
      }),
    }),
    onSuccess: () => setVisibility({}),
  });
  const submit = () => {
    if (sql.trim() && !run.isPending) run.mutate(sql);
  };
  const result = run.data ? asGrid(run.data.answer) : null;
  const error = run.error;

  return (
    <div className="grid gap-4">
      <div className="grid gap-2">
        <label htmlFor={id} className="font-medium text-sm">
          Statement
        </label>
        <Textarea
          id={id}
          value={sql}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          onChange={(event) => setSql(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              submit();
            }
          }}
          aria-describedby={`${id}-note`}
          className="min-h-36 resize-y bg-card font-mono text-[0.8125rem] leading-5"
        />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button size="sm" onClick={submit} disabled={run.isPending || !sql.trim()}>
            {run.isPending ? <Spinner /> : <Play aria-hidden="true" />}
            Run
            <Kbd className="ml-1 bg-white/20 text-current">⌘↵</Kbd>
          </Button>
          <p id={`${id}-note`} className="text-muted-foreground text-xs">
            Read-only: one SELECT, WITH or EXPLAIN statement. At most 1,000 rows, stopped after 5
            seconds.
          </p>
        </div>
      </div>

      <section aria-labelledby={`${id}-examples`} className="grid gap-2">
        <h2 id={`${id}-examples`} className="text-muted-foreground text-xs">
          Examples
        </h2>
        <div className="flex flex-wrap gap-1.5">
          {EXAMPLE_QUERIES.map((q) => (
            <Button
              key={q.title}
              variant="secondary"
              size="sm"
              className="h-7 font-normal"
              onClick={() => {
                setSql(q.sql);
                run.mutate(q.sql);
              }}
            >
              {q.title}
            </Button>
          ))}
        </div>
      </section>

      <section aria-labelledby={`${id}-result`} aria-live="polite" className="grid gap-2">
        <h2 id={`${id}-result`} className="sr-only">
          Result
        </h2>
        {error ? (
          <div
            role="alert"
            className="rounded-2xl border border-destructive/30 bg-destructive/8 px-4 py-3 text-sm"
          >
            <p className="font-medium text-destructive">
              {error instanceof ApiError && error.status === 504
                ? 'The query ran past its time limit and was stopped'
                : 'The query did not run'}
            </p>
            <p className="mt-1 whitespace-pre-wrap font-mono text-[0.8125rem]">{error.message}</p>
          </div>
        ) : result && run.data ? (
          <>
            <p className="text-muted-foreground text-sm">
              {run.data.answer.rows.length.toLocaleString('en-US')}{' '}
              {run.data.answer.rows.length === 1 ? 'row' : 'rows'} in {run.data.answer.ms} ms
              {run.data.answer.truncated && `. ${TRUNCATED[run.data.answer.truncated]}.`}
            </p>
            {result.columns.length > 0 && (
              <DataGrid
                columns={result.columns}
                rows={result.rows}
                caption="The query's result; the column headers sort it"
                visibility={visibility}
                onVisibilityChange={setVisibility}
              />
            )}
          </>
        ) : (
          <p className="text-muted-foreground text-sm">
            Run the statement, or pick an example, to see its rows here.
          </p>
        )}
      </section>
    </div>
  );
}
