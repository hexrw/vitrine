// The user guide for the helper and the master: two read tools, declared once and offered to both
// in every kind of turn (the master takes them by name, as it takes the helper's reads), and the
// one piece of guidance both prompts carry: a map of what Vitrine can do, generated from the
// guide's index once per process so the prompt stays byte-stable, and when to look (docs/guide.md).
import { z } from 'zod';
import { ToolRefusal } from '../core/agent/driver.ts';
import {
  GuideRefusal,
  guideDir,
  guideIndex,
  guideMap,
  READ_MAX,
  readGuide,
  SEARCH_MAX,
  searchGuide,
} from '../core/guide.ts';
import type { HelperStep } from '../shared/types.ts';
import type { HelperTool } from './helper/tools.ts';

export const GUIDE_TOOL_NAMES = ['search_guide', 'read_guide'] as const;

/** Both tools' answer when the guide's folder holds no page: said in words, never "no match". */
export const GUIDE_MISSING =
  'The guide is not installed: Vitrine found no guide pages, so there is nothing to search or read.';

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;

export interface GuideToolOptions {
  /** The guide's folder: the checkout's guide/ by default. */
  dir?: string;
  /** Where a call's step goes, as the agents' other reads record theirs (the answer's steps). */
  record?: (step: HelperStep) => void;
}

/** search_guide and read_guide over the guide, each call recorded as a step. */
export function guideTools({ dir = guideDir(), record }: GuideToolOptions = {}): HelperTool[] {
  return [
    {
      name: 'search_guide',
      summary: 'search Vitrine’s user guide for how to do something',
      description: `Search Vitrine's user guide: how to do something in the app, where something is, what a word in the app means, why the app did something. query: the owner's words ("pair a device", "connect my phone"). At most ${SEARCH_MAX} pages, best first, each with id, title, summary and the heading that matches best; read one with read_guide.`,
      readOnly: true,
      input: { query: z.string().min(1).max(200) },
      run: async (args) => {
        const { query } = args as { query: string };
        const index = guideIndex(dir);
        if (index.pages.length === 0) throw new ToolRefusal(GUIDE_MISSING);
        const pages = searchGuide(index, query).map(({ score: _score, ...hit }) => hit);
        record?.({ tool: 'search_guide', count: pages.length, subject: clip(query.trim(), 60) });
        return pages.length > 0
          ? { pages }
          : {
              pages,
              note: 'No page matches those words; try other words or say the guide has nothing.',
            };
      },
    },
    {
      name: 'read_guide',
      summary: 'read a page of the user guide',
      description: `One page of Vitrine's user guide as text, or one heading's part of it. id: from search_guide. heading: optional, a heading of that page. At most ${READ_MAX.toLocaleString('en-US')} characters; a longer page ends with "more under:" and the headings to read next.`,
      readOnly: true,
      input: { id: z.string().min(1).max(120), heading: z.string().max(120).optional() },
      run: async (args) => {
        const { id, heading } = args as { id: string; heading?: string };
        const index = guideIndex(dir);
        if (index.pages.length === 0) throw new ToolRefusal(GUIDE_MISSING);
        try {
          const read = readGuide(index, id, heading);
          record?.({ tool: 'read_guide', subject: clip(read.title, 60) });
          return { id: read.id, title: read.title, section: read.section, text: read.text };
        } catch (error) {
          if (error instanceof GuideRefusal) throw new ToolRefusal(error.message);
          throw error;
        }
      },
    },
  ];
}

// ------------------------------------------------------------------ the guidance

/** The app's own nouns: said about the app, they mean Vitrine (from the glossary's words). */
// biome-ignore format: a list
const NOUNS = [
  'session', 'To do', 'Inbox', 'master', 'helper', 'routine', 'reminder', 'wake-up',
  'remote access', 'pair', 'device', 'vault', 'skill', 'plugin', 'section', 'project', 'ticket',
  'usage', 'limits', 'heavy slot', 'improvement', 'start options', 'prepared prompt',
  'saved prompt',
];

/** The rule on looking things up, word for word in both prompts. */
export const GUIDE_RULE =
  'When the owner asks how to do something, where something is, what a word in the app means, or why the app did something: search the guide first and answer from what it says, with the page’s steps; say which page. Never describe steps from memory, and never guess that an option exists. If the guide has nothing, say so, say what you looked for, and offer the nearest page.';

const OUTSIDE = {
  helper: 'answer that it is outside what you do',
  master: 'treat it as a question for a session',
} as const;

/** The guidance without the map: the rule and how to tell the owner means Vitrine. */
export function guideRules(agent: keyof typeof OUTSIDE): string {
  return [
    `- ${GUIDE_RULE}`,
    `- The owner means Vitrine when they use the app’s own nouns about the app (${NOUNS.join(', ')}), or ask with no other subject: "how do I pair my phone" is about Vitrine; "how do I pair bluetooth headphones on Linux" is not: ${OUTSIDE[agent]}.`,
  ].join('\n');
}

/** The guidance for one guide folder: the map, then the rules. */
export function guidanceFor(agent: keyof typeof OUTSIDE, dir: string = guideDir()): string {
  const index = guideIndex(dir);
  const map =
    index.pages.length > 0
      ? `Vitrine’s user guide (search_guide, read_guide), its sections and pages:\n${guideMap(index)}`
      : 'Vitrine’s user guide is not on this install: say so when asked how to do something.';
  return `${map}\n${guideRules(agent)}`;
}

const made = new Map<string, string>();

/**
 * The guidance a prompt carries, made once per process (at the first prompt after start-up), so
 * a page changed later never changes the prompt and its cache; the tools still read the new page.
 */
export function guideGuidance(agent: keyof typeof OUTSIDE): string {
  let text = made.get(agent);
  if (text === undefined) {
    text = guidanceFor(agent);
    made.set(agent, text);
  }
  return text;
}
