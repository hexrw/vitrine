// Where the Claude Agent SDK comes from. In a checkout's build it is inside the program. A release's
// program is built without it (scripts/build-bin --without-sdk), since it is Anthropic's and under
// its own terms: install.sh fetches it from the public npm registry into the release's own folder,
// and it is loaded from there. Either way only on first use, so the command and the hooks never
// parse it.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { programDir } from '../paths.ts';

export type SdkModule = typeof import('@anthropic-ai/claude-agent-sdk');

/** Written into the program by scripts/build-bin --without-sdk (`--define`). */
declare const VITRINE_SDK_APART: boolean | undefined;

/** Whether this program was built without the SDK. */
export const sdkApart = (): boolean => typeof VITRINE_SDK_APART === 'boolean' && VITRINE_SDK_APART;

/** The SDK's file beside a program built without it; install.sh puts it there (sdk_steps). */
export const sdkFile = (folder = programDir()): string =>
  join(folder, 'node_modules', '@anthropic-ai', 'claude-agent-sdk', 'sdk.mjs');

/** The SDK from its file, or a sentence on how to get it. */
export async function sdkFrom(folder = programDir()): Promise<SdkModule> {
  const file = sdkFile(folder);
  if (!existsSync(file)) {
    throw new Error(
      `the Claude Agent SDK is missing, which the install downloads: run ${join(folder, 'install.sh')} again with a network`,
    );
  }
  return import(file);
}

export const agentSdk = (): Promise<SdkModule> =>
  sdkApart() ? sdkFrom() : import('@anthropic-ai/claude-agent-sdk');

/** Doctor's line on a program built without the SDK; null for one that has it inside. */
export async function sdkLine(folder = programDir(), apart = sdkApart()): Promise<string | null> {
  if (!apart) return null;
  try {
    await sdkFrom(folder);
    return `loads from ${sdkFile(folder)}`;
  } catch (error) {
    return `NOT there: ${(error as Error).message}. Chat sessions, the helper, the master and Branch need it; sessions in a terminal do not`;
  }
}
