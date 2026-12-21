// `vitrine guide`: the user guide's search in a terminal, the same search the helper and the
// master use (src/core/guide.ts), with no model; `--read ID` prints a page (docs/guide.md).
//   guide WORDS...            the best pages: id, title, summary, the heading that matches
//   guide --read ID [--heading H]
//   guide --list              every page by section
import {
  GuideRefusal,
  guideDir,
  guideIndex,
  readGuide,
  searchGuide,
  sectionsOf,
} from '../core/guide.ts';
import { type CommandSpec, die, type Input } from './args.ts';

function run(input: Input): void {
  const index = guideIndex();
  if (index.pages.length === 0) die(`no user guide found in ${guideDir()}`, 1);
  const read = input.str('read');
  if (read !== undefined) {
    try {
      console.log(readGuide(index, read, input.str('heading')).text);
    } catch (error) {
      if (error instanceof GuideRefusal) die(error.message, 1);
      throw error;
    }
    return;
  }
  if (input.flag('list')) {
    for (const { section, pages } of sectionsOf(index)) {
      console.log(section);
      for (const page of pages) console.log(`  ${page.id}  ${page.title}`);
    }
    return;
  }
  const words = input.strs('words').join(' ').trim();
  if (!words) die('give words to search for, --read ID or --list', 2);
  const hits = searchGuide(index, words);
  if (hits.length === 0) {
    console.log(`No page matches "${words}". vitrine guide --list shows every page.`);
    process.exitCode = 3;
    return;
  }
  for (const hit of hits) {
    console.log(`${hit.id}  ${hit.title}`);
    console.log(`  ${hit.summary}`);
    if (hit.heading) console.log(`  best part: ${hit.heading}`);
  }
}

export const GUIDE: CommandSpec[] = [
  {
    name: 'guide',
    group: 'look',
    summary: "Search Vitrine's user guide, or print one of its pages",
    details: [
      'The same search the helper and the master use, with no model: the best pages first, ' +
        'each with its id, title, summary and the part that matches best. --read prints a page ' +
        '(or one heading of it) by its id. Exit 3 when nothing matches.',
    ],
    examples: [
      'vitrine guide pair a device',
      'vitrine guide --read remote/pair-a-device',
      'vitrine guide --list',
    ],
    args: [{ name: 'words', help: 'what to look for, such as "connect my phone"', count: '*' }],
    options: [
      { name: 'read', type: 'string', metavar: 'ID', help: 'print the page with this id' },
      { name: 'heading', type: 'string', help: 'with --read: only this heading’s part' },
      { name: 'list', type: 'boolean', help: 'every page, by section' },
    ],
    run,
  },
];
