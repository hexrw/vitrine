// `vitrine presence`: what this computer is and whether its person is at it now (docs/machine.md).
// Read as it runs, by this process, so it answers with the server down too; nothing is recorded,
// and nothing is enforced by it: an agent asks before it shows a window, and decides.
import { open } from '../core/db.ts';
import { lastLoad } from '../core/load-file.ts';
import { computerChoice, machineState, presenceLines } from '../core/machine.ts';
import { readMachine } from '../core/machine-reads.ts';
import { localUrl } from '../core/paths.ts';
import { getSettings } from '../core/settings.ts';
import { LEVEL_WORD, loadNumbers, processWords } from '../shared/load-words.ts';
import type { KeepAwakeResponse, MachineLoadResponse } from '../shared/types.ts';
import { type CommandSpec, die, type Input } from './args.ts';

/** Whether Keep this Mac awake holds now, which the server knows; null when it does not say. */
async function keptAwake(): Promise<boolean | null> {
  try {
    const res = await fetch(`${localUrl()}/api/settings/keep-awake`, {
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return null;
    return ((await res.json()) as KeepAwakeResponse).keepAwake.holding;
  } catch {
    return null;
  }
}

/** This machine's load with its busiest processes from the server, else as it last wrote it. */
async function machineLoad(): Promise<MachineLoadResponse | null> {
  try {
    const res = await fetch(`${localUrl()}/api/machine/load?detail=1`, {
      signal: AbortSignal.timeout(6000),
    });
    if (res.ok) return (await res.json()) as MachineLoadResponse;
  } catch {
    // down: the file it wrote
  }
  const load = lastLoad();
  return load && { load };
}

/** "Its load: strained, load 14 over 1 min ...", and what is busy. */
export function loadText({ load, top }: MachineLoadResponse): string[] {
  if (!load.level) return [];
  const held = load.heldSince === null ? '' : '; nothing starts by itself until it has room';
  return [
    `Its load: ${LEVEL_WORD[load.level]}, ${loadNumbers(load)}${held}`,
    ...(top?.length ? [`Busiest of what sessions started: ${processWords(top)}`] : []),
  ];
}

async function run(input: Input): Promise<void> {
  const word = input.flag('word');
  const json = input.flag('json');
  if (word && json) die('give --word or --json, not both', 2);
  const choice = computerChoice(getSettings(open()));
  const [reads, awake, load] = await Promise.all([
    readMachine(),
    word ? null : keptAwake(),
    word ? null : machineLoad(),
  ]);
  const state = machineState(choice, reads, { keptAwake: awake, at: Date.now() });
  if (word) console.log(state.word);
  else if (json) {
    console.log(
      JSON.stringify(
        load ? { ...state, load: load.load, busiest: load.top ?? null } : state,
        null,
        2,
      ),
    );
  } else
    for (const line of [...presenceLines(state), ...(load ? loadText(load) : [])])
      console.log(line);
}

export const PRESENCE: CommandSpec[] = [
  {
    name: 'presence',
    group: 'look',
    summary: 'Whether the person is at this computer now, and what this computer is',
    details: [
      'Ask before anything that shows a window, takes the keyboard or the focus, plays a sound or ' +
        'loads the machine for long. The words: here (input in the last 2 minutes), near (in the ' +
        'last 15), away (longer ago, the screen locked, or the lid closed with no input in the last ' +
        '2 minutes), nobody (a server) and unknown (act as if they were here).',
      'It also says how loaded this computer is (fine, strained or critical) with the load, the ' +
        'memory and the three busiest programs that sessions started: on a strained one run one ' +
        'test file at a time and start no agents.',
      'Read when asked, never recorded. What this computer is can be set in Settings, Sessions, ' +
        'This computer. Exit 0 whatever the answer.',
    ],
    examples: ['vitrine presence', 'vitrine presence --word', 'vitrine presence --json'],
    options: [
      { name: 'word', type: 'boolean', help: 'the one word only' },
      { name: 'json', type: 'boolean', help: 'one JSON object' },
    ],
    run,
  },
];
