// What shows that a lesson's event happened (docs/long-living.md): something Vitrine can find, not a
// session's word for it. A record of the session (v3), a commit of its folder's repository, or a pull
// request Vitrine knows.
import { eq, or } from 'drizzle-orm';
import { parseRef } from '../card.ts';
import type { Db } from '../db.ts';
import { gitRead, gitReadEnv } from '../git.ts';
import { findRecord } from '../records.ts';
import { runCommand } from '../run.ts';
import * as t from '../schema.ts';

const COMMIT = /^[0-9a-f]{7,40}$/i;
const REQUEST = /^https?:\/\/\S+?\/(?:pull|merge_requests)\/\d+/;

/** The proof as it is kept, or why it is none. */
export async function provenBy(
  db: Db,
  sessionId: string,
  given: string,
  cwd: string,
): Promise<{ proof: string } | { wrong: string }> {
  const ref = given.trim();
  const short = parseRef(ref);
  if (short) {
    const record = findRecord(db, sessionId, short.kind, short.position);
    return record
      ? { proof: ref.toLowerCase() }
      : { wrong: `no record ${ref} in this session (vitrine card lists them)` };
  }
  const url = REQUEST.exec(ref)?.[0];
  if (url) {
    const p = t.pullRequests;
    const known = db
      .select({ url: p.url })
      .from(p)
      .where(or(eq(p.url, url), eq(p.url, `${url}/`)))
      .get();
    return known
      ? { proof: url }
      : { wrong: `Vitrine knows no pull request ${url}: vitrine link it to this session first` };
  }
  if (COMMIT.test(ref)) {
    const found = await runCommand(
      gitRead(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]),
      { cwd, env: gitReadEnv(), timeoutMs: 5000, stderr: 'ignore' },
    ).catch(() => null);
    if (found?.code === 0) return { proof: found.out.trim().slice(0, 12) };
    return { wrong: `no commit ${ref} in ${cwd}` };
  }
  return {
    wrong: `${ref} is no proof: name a record of this session (v3), a commit or a pull request’s address`,
  };
}
