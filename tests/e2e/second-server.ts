// A second Vitrine on this machine, for tests/e2e/computers.e2e.ts to link with the e2e server: the
// product's serve() on a data folder and a port of its own, one session in its store, and no
// session daemon. Run by the pinned Bun with the folder as its argument; it prints its address, a
// line of JSON on standard input changes that session's title and state, and SIGTERM stops it.
import { eq } from 'drizzle-orm';

const home = process.argv[2];
if (!home) throw new Error('usage: second-server.ts <folder>');
for (const key of Object.keys(process.env)) {
  if (key.startsWith('CLAUDE_CODE_') || key === 'CLAUDECODE' || key === 'VITRINE_ROOT') {
    delete process.env[key];
  }
}
Object.assign(process.env, {
  VITRINE_HOME: home,
  CLAUDE_CONFIG_DIR: `${home}/claude`,
  VITRINE_COMPUTER_NAME: 'Second',
  VITRINE_LINK_LOOPBACK: '1',
  VITRINE_PROVIDER_SYNC: 'off',
  VITRINE_TOKEN_HELPERS: 'off',
  VITRINE_SWITCHER_HOME: `${home}/no-switcher`,
  VITRINE_TAILSCALE_BIN: `${home}/no-such-program`,
  VITRINE_IOREG_BIN: `${home}/no-such-program`,
  VITRINE_PMSET_BIN: `${home}/no-such-program`,
});

const { open } = await import('../../src/core/db.ts');
const t = await import('../../src/core/schema.ts');
const { serve } = await import('../../src/server/serve.ts');

const ID = 'e2e-second-0001';
const db = open();
db.insert(t.sessions)
  .values({
    id: ID,
    name: 'Tidy the second computer',
    cwd: '/Users/me/second',
    status: 'ended',
    startedAt: Date.now() - 60_000,
    updatedAt: Date.now(),
  })
  .onConflictDoNothing()
  .run();

const none = async () => {
  throw new Error('no agent runs here');
};
const claude = async () => ({ ok: false, why: 'no claude here' }) as const;
const running = serve({
  host: '127.0.0.1',
  port: Number(process.argv[3] ?? 0),
  helper: { sdk: none, claude },
  master: { sdk: none, claude },
  improve: { claude },
});
process.on('SIGTERM', () => void running.stop().finally(() => process.exit(0)));
console.log(JSON.stringify({ url: running.url, session: ID }));

for await (const line of console) {
  const { title } = JSON.parse(line) as { title: string };
  db.update(t.sessions)
    .set({ name: title, updatedAt: Date.now() })
    .where(eq(t.sessions.id, ID))
    .run();
}
