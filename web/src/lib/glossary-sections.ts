// The words of project sections (docs/project-sections.md): the project page's Sections, its
// editor, and a section on a session's page. Loaded with those pages only.

const n = (value: number) => value.toLocaleString('en');

export const SECTIONS = {
  /** The project page's part, and the word for one: a project section. */
  heading: 'Sections',
  one: 'Project section',
  about:
    'Parts every session of this project fills on its page, beside Evidence. Each session is told ' +
    'their titles and your instructions when it starts and after a compaction.',
  keptIn: 'Kept in Vitrine’s data folder, never in the repository:',
  add: 'Add section',
  /** The palette's name for it. */
  addLong: 'Add a section to this project',
  empty:
    'No sections yet. A section is something every session of this project fills on its page, ' +
    'such as release notes, or how the change was tested.',
  edit: 'Edit',
  more: (title: string) => `More for ${title}`,
  moveUp: 'Move up',
  moveDown: 'Move down',
  turnOff: 'Turn off',
  turnOn: 'Turn on',
  remove: 'Remove…',
  off: 'Off',
  offNote: 'Sessions are not told about it',
  filled: (count: number) =>
    count === 1 ? 'Filled by 1 session' : `Filled by ${n(count)} sessions`,
  missingFile: 'Its instructions file is missing: sessions are told none',

  expected: {
    always: 'Always',
    done: 'When the work is done',
  },
  /** One line under the title in the list: when, and what it asks. */
  expectedLine: {
    always: 'Expected of every session',
    done: 'Expected once the work is done',
  },

  form: {
    addTitle: 'Add a section',
    editTitle: (title: string) => `Edit ${title}`,
    description:
      'Every session of this project is told the title and the instructions at its start and ' +
      'after a compaction, and fills the section on its page.',
    title: 'Title',
    titleHint: 'What the section is called on every session’s page and in the command.',
    instructions: 'Instructions',
    instructionsHint:
      'Markdown, given to every session of this project as your instructions: what to put in the ' +
      'section and how. Anyone who can change them steers those sessions.',
    write: 'Write',
    preview: 'Preview',
    previewEmpty: 'Nothing written yet.',
    count: (length: number, max: number) => `${n(length)} / ${n(max)}`,
    countLabel: (length: number, max: number) => `${n(length)} of ${n(max)} characters`,
    /** Beside the count: what the instructions cost each session (0: under 50 tokens). */
    cost: (tokens: number, long: boolean, toldMax: number) =>
      `${tokens === 0 ? 'under 50' : `about ${n(tokens)}`} tokens, told to each of this ` +
      `project's sessions at its start and after each compaction${
        long
          ? `; a long section: sessions are told at most ${n(toldMax)} characters of this ` +
            "project's sections in all, a later one cut past that"
          : ''
      }`,
    expected: 'When it is expected',
    expectedHint: {
      always:
        'From the session’s start: vitrine card lists it as still expected until it is filled.',
      done:
        'Once the session reports its work done (it sets its summary, meets its goal or opens a ' +
        'pull request): vitrine card lists it from then, and the end-of-work reminder names it once.',
    },
    summary: 'Ask for a summary',
    summaryHint: 'A text the session writes in the section.',
    length: 'Its length, in characters',
    from: 'From',
    to: 'To',
    lengthHint: 'Leave a field empty for no bound. A summary outside the range is refused.',
    item: 'Ask for at least one item',
    itemHint:
      'A video, screenshot, file or note the session puts in the section (--section "<title>").',
    on: 'On',
    onHint: 'Off: sessions are not told about it and it is not expected.',
    save: 'Save',
    saving: 'Saving',
    cancel: 'Cancel',
    saved: (title: string) => `Saved ${title}`,
    added: (title: string) => `Added ${title}`,
    notSaved: 'Could not save the section',
    changedOnDisk:
      'The instructions changed since you opened them (in their file, or another tab). The ' +
      'newest text is loaded below; make your change again.',
  },

  removeDialog: {
    title: (title: string) => `Remove ${title}?`,
    body: (count: number) =>
      `Sessions of this project are no longer told about it. ${
        count === 0
          ? 'No session has filled it yet.'
          : `What ${count === 1 ? 'the 1 session' : `the ${n(count)} sessions`} filled stays on ${
              count === 1 ? 'its page' : 'their pages'
            }, marked as from a removed section.`
      } Its instructions move to the folder’s removed/.`,
    confirm: 'Remove',
    removed: (title: string) => `Removed ${title}`,
    notRemoved: 'Could not remove the section',
  },
  couldNotRead: 'Could not read the sections',
  notMoved: 'Could not change the order',
  notSwitched: 'Could not turn the section off or on',

  /** On a session's page. */
  state: {
    empty: 'Empty',
    incomplete: (missing: string) => `Missing ${missing}`,
    filled: 'Filled',
    na: 'Does not apply',
  },
  notYet: 'Expected once the work is done',
  removedMark: 'From a removed section',
  offMark: 'Turned off',
  steps: 'Steps',
  items: 'Items',
  instructionsOf: 'What the project asks',
  editInProject: 'Edit in the project',
  filledBy: { agent: 'Filled by the session', owner: 'Filled by you' },
  nothingFilled: 'Nothing filled yet.',
  allInSections: 'Everything this session showed is in its sections above.',
  howToFill: (title: string) =>
    `The session fills it with: vitrine section "${title}" --summary "…"`,
} as const;
