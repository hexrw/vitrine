// A fake `bw` in a test's folder (tests/fake-bw.ts): an executable named bw that answers from a
// fixture the test can change between cases, and the log of every call. Invented names and
// secrets only; each secret is long enough to be masked and distinct enough to grep for.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { FakeBwCall, FakeBwFixture } from './fake-bw.ts';

export const BW_SECRETS = {
  clientId: 'user.0f1e2d3c-fixture-client-id',
  clientSecret: 'fixtureClientSecret9QxZr',
  password: 'fixture master passphrase 42',
  session: 'FIXTURESESSIONKEYabcdefghijklmnopqrstuvwxyz0123456789==',
  itemPassword: 'item-Pa55word-from-vaultwarden',
  notes: 'vaultwarden note: recovery 7777-8888',
  fieldValue: 'vw-field-value-31415',
  totpSecret: 'KRSXG5CTMVRXEZLUKN2XAZLD',
} as const;

/** The one-time code the fake answers for the item with a code. */
export const BW_CODE = '492039';

export function bwItems(): unknown[] {
  return [
    {
      object: 'item',
      id: 'item-staging',
      type: 1,
      name: 'Staging admin',
      notes: BW_SECRETS.notes,
      fields: [{ name: 'api key', value: BW_SECRETS.fieldValue, type: 1 }],
      login: {
        username: 'admin',
        password: BW_SECRETS.itemPassword,
        totp: `otpauth://totp/Example:admin?secret=${BW_SECRETS.totpSecret}&period=30&digits=6`,
        uris: [{ match: null, uri: 'https://staging.example.com' }],
      },
    },
    {
      object: 'item',
      id: 'item-billing',
      type: 2,
      name: 'Billing notes',
      notes: BW_SECRETS.notes,
      fields: [],
      login: null,
    },
    {
      object: 'item',
      id: 'item-card',
      type: 3,
      name: 'Company card',
      card: { number: '4111111111111111' },
    },
  ];
}

export interface FakeBw {
  /** The executable to give as the `vaultBw` setting or put on PATH (its folder). */
  path: string;
  dir: string;
  /** Changes the fixture for the next calls. */
  set: (change: Partial<FakeBwFixture>) => void;
  /** Every call so far. */
  calls: () => FakeBwCall[];
  /** The log's raw text, for grepping secrets. */
  logText: () => string;
}

export function writeFakeBw(root: string): FakeBw {
  const dir = join(root, 'fake-bw-bin');
  mkdirSync(dir, { recursive: true });
  const fixturePath = join(root, 'fake-bw.json');
  const log = join(root, 'fake-bw.log');
  const base: FakeBwFixture = {
    log,
    version: '2026.3.0',
    clientId: BW_SECRETS.clientId,
    clientSecret: BW_SECRETS.clientSecret,
    password: BW_SECRETS.password,
    session: BW_SECRETS.session,
    email: 'someone@example.com',
    items: bwItems(),
    totp: { 'item-staging': BW_CODE },
  };
  let fixture = base;
  const write = () => writeFileSync(fixturePath, JSON.stringify(fixture));
  write();
  const path = join(dir, 'bw');
  writeFileSync(
    path,
    `#!/bin/sh\nexec "${process.execPath}" "${resolve(import.meta.dir, 'fake-bw.ts')}" "${fixturePath}" "$@"\n`,
  );
  chmodSync(path, 0o755);
  const logText = () => (existsSync(log) ? readFileSync(log, 'utf8') : '');
  return {
    path,
    dir,
    set: (change) => {
      fixture = { ...base, ...change };
      write();
    },
    calls: () =>
      logText()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as FakeBwCall),
    logText,
  };
}
