// Why a long-living session waits, stopped, or is about to go on (docs/long-living.md), in the words
// its page, its card and the command all use. The Inbox says a stop at more length
// (src/core/long/stop-words.ts).
import type { KeepWhy, StopWhy } from './long-keep.ts';
import type { LongMay, LongWord } from './types.ts';

export const LONG_WORDS: Readonly<Record<LongWord, string>> = {
  going: 'Going on',
  waiting: 'Waits',
  paused: 'Paused',
  stopped: 'Stopped',
};

export const KEEP_WORDS: Readonly<Record<KeepWhy, string>> = {
  gone: 'it is archived',
  moving: 'it is moving to another computer',
  elsewhere: 'it runs in another terminal',
  'paused-all': 'all long-living sessions are paused',
  paused: 'you paused it',
  stopped: 'it stopped',
  working: 'it works',
  dialog: 'it asks you something in its terminal',
  starting: 'it is starting',
  asleep: 'it was put to sleep',
  goal: 'it follows a goal of Claude Code’s own',
  interrupted: 'you stopped its last response',
  'wake-up': 'a wake-up it asked for is to come',
  clock: 'the computer just woke',
  'owner-here': 'you wrote to it, or typed, a moment ago',
  draft: 'its box holds text you have not sent',
  quiet: 'quiet hours',
  unwatched: 'its permissions ask for nothing, and you did not allow that with nobody watching',
  unguarded: 'Claude Code does not ask Vitrine before a command yet: run vitrine hooks install',
  limit: 'a usage limit is reached',
  compacting: 'its context is being compacted',
  background: 'its own work runs in the background',
  'just-ended': 'its turn just ended',
  spacing: 'it was asked to go on less than 10 minutes ago',
  'day-nudges': 'it went on by itself as often as it may in a day',
  time: 'every step left waits for a time',
  teammate: 'every step left waits for a teammate’s task',
  load: 'this machine is under load',
  'plan-share': 'what is left of your plan’s limits is kept for you',
  'team-paused': 'its team is paused',
  'nothing-left': 'nothing is left to do',
};

export const STOP_WORDS: Readonly<Record<StopWhy, string>> = {
  owner: 'every step left waits for you',
  budget: 'today’s budget is used',
  'budget-all': 'today’s budget of all long-living sessions is used',
  week: 'your plan’s week runs ahead of its pace',
  'no-progress': 'nothing came of its last turns',
  failure: 'the same command keeps failing',
  login: 'Claude Code is not logged in',
  billing: 'Claude refused it because of billing',
  model: 'its model is not available',
  compaction: 'its compaction failed three times',
  unreachable: 'Vitrine could not type into it',
};

const known = <T extends string>(words: Readonly<Record<T, string>>, key: string): key is T =>
  Object.hasOwn(words, key);

/** Why, in words; one that another build wrote is shown as it is. */
export function whyWords(word: LongWord | null, why: string | null): string | null {
  if (!why) return null;
  if (word === 'stopped' && known(STOP_WORDS, why)) return STOP_WORDS[why];
  return known(KEEP_WORDS, why) ? KEEP_WORDS[why] : why;
}

/** "Waits: quiet hours", or the word alone. */
export function longLine(word: LongWord | null, why: string | null): string {
  if (!word) return 'Not looked at yet';
  const words = word === 'paused' ? null : whyWords(word, why);
  return words ? `${LONG_WORDS[word]}: ${words}` : LONG_WORDS[word];
}

/** What each tick allows a session with nobody there. */
export const MAY_WORDS: Readonly<Record<LongMay, string>> = {
  merge: 'Merge pull requests',
  deploy: 'Deploy and publish releases',
  'force-push': 'Force-push',
  delete: 'Delete branches, and files outside its folder',
  people: 'Write to people (comments, reviews, mail)',
};
