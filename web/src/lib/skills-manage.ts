// What the Skills page's actions work out before they ask the server: where a skill can go (every
// place but its own), what each checkout is called, the way back after a move (the undo), and what
// a switch's state is in words' terms. Plain data in, plain data out; loaded with the Skills page.
import type {
  SkillDestination,
  SkillMoveRequest,
  SkillOverride,
  SkillSummary,
  SkillSwitch,
} from '@shared/types';
import { SOURCE_KIND } from './glossary-skills';

export interface DestinationChoice {
  key: string;
  label: string;
  checkouts: { index: number; label: string; path: string }[];
}

/** A path's last part. */
export const lastPart = (path: string): string =>
  path
    .replace(/[/\\]+$/, '')
    .split(/[/\\]/)
    .pop() ?? path;

/** Every place a skill from `source` can go: Personal, then each project, its own source left out. */
export function destinationChoices(
  destinations: readonly SkillDestination[],
  source: string,
): DestinationChoice[] {
  return destinations
    .filter((d) => d.key !== source)
    .map((d) => ({
      key: d.key,
      label: d.kind === 'personal' ? SOURCE_KIND.personal : (d.name ?? d.key),
      checkouts: d.checkouts.map((path, index) => ({ index, label: lastPart(path), path })),
    }));
}

const join = (...parts: string[]) => parts.join('/').replace(/\/{2,}/g, '/');

/**
 * Where to send a skill back to after a move, from the path it had: the destination and checkout
 * whose skills folder held it. Null when no known place did (the move cannot be undone from here).
 */
export function returnTrip(
  from: string,
  destinations: readonly SkillDestination[],
): SkillMoveRequest | null {
  const folder = lastPart(from);
  for (const d of destinations) {
    for (const [checkout, root] of d.checkouts.entries()) {
      const skills = d.kind === 'personal' ? join(root, 'skills') : join(root, '.claude', 'skills');
      if (join(skills, folder) === from) return { to: d.key, checkout };
    }
  }
  return null;
}

/** How Claude sees a skill, from its switch and override: what the page says of it. */
export type SwitchState = 'on' | 'off' | 'nameOnly' | 'menuOnly' | 'pluginOff';

export function switchState(
  skill: Pick<SkillSummary, 'off' | 'override' | 'switchable'>,
  sw?: Pick<SkillSwitch, 'kind'> | null,
): SwitchState {
  const plugin = (sw?.kind ?? skill.switchable) === 'plugin';
  if (skill.off) return plugin ? 'pluginOff' : 'off';
  const override: SkillOverride | null | undefined = skill.override;
  if (override === 'name-only') return 'nameOnly';
  if (override === 'user-invocable-only') return 'menuOnly';
  return 'on';
}
