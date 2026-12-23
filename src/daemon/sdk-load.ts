// How the daemon's process gets the Agent SDK: on the first start of a session through it, so a
// daemon that runs none never loads it, with the process guarded from then on.
//
// The SDK is other people's code in the process that holds every session. A promise it leaves
// rejected with nobody listening, or an error it throws outside any call, would end the daemon and
// with it every terminal. Once the SDK is loaded such an error is logged, and the daemon goes on.
import { loadSdk } from '../core/agent/driver.ts';
import { type RuntimeHost, wordsOf } from './sdk.ts';

type Load = RuntimeHost['load'];
type Sdk = Awaited<ReturnType<Load>>;

/**
 * Tests only: the module to load in place of the Agent SDK, from $VITRINE_SESSION_SDK. It counts
 * only beside $VITRINE_SESSION_CLAUDE, the claude the tests give the daemon in the same way.
 */
export function fakeSdkPath(env: Record<string, string | undefined> = process.env): string | null {
  return (env.VITRINE_SESSION_CLAUDE && env.VITRINE_SESSION_SDK) || null;
}

const isSdk = (module: unknown): module is Sdk =>
  typeof module === 'object' &&
  module !== null &&
  'query' in module &&
  typeof module.query === 'function';

let guarded = false;

function guardProcess(log: (line: string) => void): void {
  if (guarded) return;
  guarded = true;
  const goesOn = (what: string) => (error: unknown) =>
    log(`${what}, and the daemon goes on: ${wordsOf(error)}`);
  process.on('unhandledRejection', goesOn('a rejection nobody handled'));
  process.on('uncaughtException', goesOn('an error nobody caught'));
}

async function load(log: (line: string) => void): Promise<Sdk> {
  guardProcess(log);
  const fake = fakeSdkPath();
  if (!fake) return loadSdk();
  log(`sessions through the Agent SDK run on ${fake} (VITRINE_SESSION_SDK)`);
  const module: unknown = await import(fake);
  if (!isSdk(module)) throw new Error(`${fake} exports no query`);
  return module;
}

/** The loader for the daemon's process; a load that failed is tried again at the next start. */
export function daemonSdk(log: (line: string) => void): Load {
  let loading: Promise<Sdk> | null = null;
  return () => {
    loading ??= load(log).catch((error: unknown) => {
      loading = null;
      throw error;
    });
    return loading;
  };
}
