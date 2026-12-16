// `vitrine icon`: the session's icon and colour for its row in the Sessions list, on the board
// and in pickers. The session picks them itself, early (the instructions block and one hook note
// ask once); the owner's choice from a page always stays. `--search` finds names across the
// offered sets, `--suggest` names that fit the session and the colours its project uses least.
import { eq } from 'drizzle-orm';
import { IconSource } from '../core/icon-source.ts';
import {
  chosenIcon,
  leastUsedColors,
  sameIconRunning,
  setSessionIcon,
} from '../core/icon-store.ts';
import { sessionText, suggestIcons } from '../core/icon-suggest.ts';
import * as t from '../core/schema.ts';
import { getSettings } from '../core/settings.ts';
import { ICON_SETS, iconName } from '../shared/icon-sets.ts';
import { ICON_COLORS, isIconColor } from '../shared/icons.ts';
import { type CommandSpec, die, type Input } from './args.ts';
import { openSession } from './common.ts';

/** How long setting an icon waits for its set to check the name exists. */
const CHECK_WAIT_MS = 10_000;
/** How long a search waits for sets not kept yet (the first search fetches them). */
const SEARCH_WAIT_MS = 15_000;
const SEARCH_SHOWN = 12;

/** Names near one that does not exist: its words, each cut shorter until something matches. */
async function closeNames(source: IconSource, name: string): Promise<string[]> {
  const words = name.replace(/^[^:]+:/, '').split('-');
  for (let cut = 0; cut < 4; cut++) {
    const query = words
      .map((w) => (w.length - cut >= 3 ? w.slice(0, w.length - cut) : w))
      .join(' ');
    const found = await source.search(query, { limit: 6 });
    if (found.names.length > 0) return found.names;
  }
  return [];
}

const BY = { agent: 'chosen by this session', owner: 'chosen by the owner' } as const;

async function icon(input: Input): Promise<void> {
  const { db, sid } = openSession(input);
  const source = new IconSource({ allowed: () => getSettings(db).iconFetch !== false });
  const row = db
    .select({ icon: t.sessions.icon, projectId: t.sessions.projectId })
    .from(t.sessions)
    .where(eq(t.sessions.id, sid))
    .get();
  const projectId = row?.projectId ?? null;
  const words = input.str('search');
  if (words !== undefined) {
    const found = await source.search(words, { limit: SEARCH_SHOWN, waitMs: SEARCH_WAIT_MS });
    console.log(found.names.length > 0 ? found.names.join(' ') : `nothing found for "${words}"`);
    if (found.searched < found.sets) {
      console.log(`(searched ${found.searched} of ${found.sets} sets; the rest are on their way)`);
    }
    return;
  }
  if (input.flag('suggest')) {
    const { names, colors } = await suggestIcons(db, source, sessionText(db, sid), {
      projectId,
      sessionId: sid,
    });
    console.log(`icons    ${names.join(' ')}`);
    console.log(`colours  ${colors.join(' ')} (least used in this project)`);
    console.log('set      vitrine icon NAME --color COLOUR');
    return;
  }
  const name = input.str('name');
  const current = chosenIcon(row?.icon);
  if (name === undefined) {
    console.log(
      current
        ? `icon      ${current.name} ${current.color} (${BY[current.by]})`
        : 'icon      none yet: its letter shows (vitrine icon --suggest)',
    );
    return;
  }
  if (!iconName(name)) {
    die(`icon: set:name from ${ICON_SETS.map((s) => s.prefix).join(', ')}, such as lucide:bug`);
  }
  const given = input.str('color');
  if (given !== undefined && !isIconColor(given)) {
    die(`icon: --color is one of ${ICON_COLORS.join(', ')}`);
  }
  if (current?.by === 'owner') {
    console.log(
      `kept: the owner chose this session's icon (${current.name} ${current.color}); nothing changed`,
    );
    return;
  }
  const exists = await source.exists(name, CHECK_WAIT_MS);
  if (exists === false) {
    const close = await closeNames(source, name);
    die(`icon: no ${name}${close.length > 0 ? `; close: ${close.join(' ')}` : ''}`);
  }
  const color = given ?? leastUsedColors(db, projectId, sid)[0] ?? 'blue';
  const outcome = setSessionIcon(db, sid, { name, color }, 'agent');
  if (outcome === 'kept') {
    console.log(`kept: the owner chose this session's icon; nothing changed`);
    return;
  }
  console.log(`icon      ${name} ${color} (${BY.agent})`);
  const twins = sameIconRunning(db, sid, projectId, { name, color });
  if (twins.length > 0) {
    const free = leastUsedColors(db, projectId, sid).slice(0, 3).join(', ');
    console.log(
      `note: "${twins[0]}" in this project already shows ${name} in ${color}; another colour tells them apart (least used: ${free})`,
    );
  }
  if (exists === null) {
    console.log(
      `note: ${name} could not be checked (its set is not here yet); it shows once it is`,
    );
  }
}

export const ICON: CommandSpec[] = [
  {
    name: 'icon',
    group: 'records',
    summary: "Show or set the session's icon and colour",
    details: [
      'Its mark in the Sessions list, on the board and in pickers. Pick one early, once you know ' +
        'what the session is about: --suggest lists names that fit it and the colours its ' +
        'project uses least; --search finds more. A name is set:name from an open icon set ' +
        `(${ICON_SETS.map((s) => s.prefix).join(', ')}); a colour is one of ${ICON_COLORS.join(', ')} ` +
        '(least used in the project when left out). The owner can change it from any page; ' +
        'their choice stays and this command then changes nothing. Without a name it shows ' +
        'the icon.',
    ],
    session: true,
    args: [{ name: 'name', count: '?', help: 'set:name, such as lucide:bug' }],
    options: [
      { name: 'color', type: 'string', metavar: 'COLOUR', help: 'a colour of the palette' },
      { name: 'search', type: 'string', metavar: 'WORDS', help: 'find names by words' },
      { name: 'suggest', type: 'boolean', help: 'names that fit this session, and colours' },
    ],
    examples: [
      'vitrine icon --suggest',
      'vitrine icon --search "shopping cart"',
      'vitrine icon lucide:shopping-cart --color teal',
    ],
    run: icon,
  },
];
