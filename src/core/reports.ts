// A session's reports, read back for the API: the newest substantial reply
// (the turn in progress included) and the reports of the turns before it.
// What counts as a report is decided in extract.ts (SUBSTANTIAL, MAX.report).
import { desc, eq } from 'drizzle-orm';
import type { ActivityState, Report, ReportResponse } from '../shared/types.ts';
import type { Db } from './db.ts';
import { MAX } from './extract.ts';
import * as t from './schema.ts';

const PREVIOUS = 5;

// clip() cuts on a word boundary within the last fifth and adds an ellipsis.
const toReport = (at: number, turnAt: number | null, text: string): Report => ({
  at,
  turnAt,
  text,
  clipped: text.endsWith('…') && text.length >= MAX.report * 0.8,
});

export function sessionReport(db: Db, sessionId: string, state: ActivityState): ReportResponse {
  const row = db
    .select({
      report: t.activity.report,
      reportAt: t.activity.reportAt,
      reportTurnAt: t.activity.reportTurnAt,
    })
    .from(t.activity)
    .where(eq(t.activity.sessionId, sessionId))
    .get();
  const report =
    row?.report && row.reportAt !== null
      ? toReport(row.reportAt, row.reportTurnAt, row.report)
      : null;
  const previous = db
    .select()
    .from(t.activityReports)
    .where(eq(t.activityReports.sessionId, sessionId))
    .orderBy(desc(t.activityReports.at), desc(t.activityReports.id))
    .all()
    // The newest report is often also the last ended turn's.
    .filter((r) => !(report && r.at === report.at && r.text === report.text))
    .slice(0, PREVIOUS)
    .map((r) => toReport(r.at, r.turnAt, r.text));
  return { sessionId, state, report, previous, now: Date.now() };
}
