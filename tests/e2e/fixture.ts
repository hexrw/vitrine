// What the seeded store holds, by name: seed.ts writes it, the spec looks for
// it. Plain data with no imports, so the Playwright runner (Node) can load it.

/**
 * Settings the seed sets away from their defaults: the Sessions page's specs work in its terminal
 * (the chat's own specs switch to the chat), and every page shows, as on an install already in use
 * (Advanced mode, which the last migration turns on for such a store; simple-mode.e2e.ts takes it
 * off to see a new install). A spec that resets settings puts these back after.
 */
/** The only project key the e2e server's fake Composio accepts (tests/composio-stub.ts). */
export const COMPOSIO_KEY = 'ak_e2eFakeComposioKey0123456789';

export const SEEDED_SETTINGS = { sessionDefaultView: 'terminal', advancedMode: true } as const;

/** The sessions, one per board state, with and without evidence. */
export const SESSIONS = {
  /** Working; the most evidence, every record kind, a transcript and a diff. */
  cart: {
    id: 'e2e00000-0000-4000-8000-00000000ca47',
    name: 'Fix the cart total after removing a coupon',
  },
  /** Waiting on the owner with an open question. */
  checkout: {
    id: 'e2e00000-0000-4000-8000-0000000c4ec0',
    name: 'Add a gift message to checkout',
  },
  /** Idle, no evidence. */
  search: {
    id: 'e2e00000-0000-4000-8000-00000005ea4c',
    name: 'Speed up product search',
  },
  /** Ended, with evidence and an item in the trash. */
  invoices: {
    id: 'e2e00000-0000-4000-8000-0000000001c0',
    name: 'Export invoices as CSV',
  },
  /** Ended, no evidence. */
  shipping: {
    id: 'e2e00000-0000-4000-8000-0000000005b1',
    name: 'Review the shipping rates change',
  },
} as const;

/** The board's state groups as the UI names them. */
export const GROUPS = ['Asking now', 'Working', 'Idle', 'Ended'] as const;

/** The cart session's items, in page order. */
export const CART_ITEMS = {
  before: 'Cart before the fix',
  after: 'Cart after the fix',
  video: 'Removing a coupon',
  diagram: 'Checkout request path',
  log: 'API log of the cart update',
  link: 'Pull request',
  note: 'What to look at',
} as const;

/** Sections of the cart session's items. */
export const CART_SECTIONS = { before: 'Before', after: 'After', flow: 'Flow' } as const;

/** The cart session's subagent, which checks checkout in a browser (its calls show in Activity). */
export const CART_AGENT = {
  id: 'e2eqa0000000001',
  description: 'Check checkout in the browser',
  page: 'http://localhost:4000/checkout',
} as const;

export const CHECKOUT_ITEM = 'Gift message field';
export const INVOICE_ITEM = 'Invoice export sample';
/** The invoices session's item that is already in the trash. */
export const TRASHED_ITEM = 'Old export screen';

/** A phrase only the cart session's note holds. */
export const SEARCH_PHRASE = 'marzipan';
export const NOTE_BODY = `Rounding happens once, at checkout. The ${SEARCH_PHRASE} coupon from the demo shop is the one to try.`;

export const OPEN_QUESTION = 'Keep the old checkout endpoint for one release?';

/**
 * How the cart and invoices sessions confirmed their work: the cart's test failed first and
 * passes, it was seen in a browser with steps and a line for the owner, and one thing was not
 * checked; the invoices' export ran and waits for the owner's check.
 */
export const CHECKS = {
  command: 'bun test tests/cart.test.ts',
  test: 'The cart test',
  browser: 'Removed a coupon in Chrome',
  at: 'http://localhost:3000/cart/42',
  steps: ['Open the cart with the coupon SAVE15 applied', 'Remove SAVE15'],
  expect: 'The total drops from 42.00 to 35.70',
  yourself:
    'Watch the Flow video, or open /cart/42 on staging and remove SAVE15: the total reads 35.70',
  notChecked: 'The receipt email shows the new total',
  why: 'No mail provider in this environment',
  invoices: 'Exported March as CSV and counted the rows',
  invoicesYourself: 'On the billing page, choose March and Export: one row per invoice',
  note: 'The total still reads 42.00 on a phone',
} as const;

/** Action items for the owner: the cart's has two versions, the invoices' one has expired. */
export const ACTIONS = {
  cart: {
    title: 'Post the review reply on pull request 7',
    key: 'pr7-reply',
    first: 'Thanks for the review!',
    draft:
      'Thanks for the review!\n\n  - the total is recomputed on the server now\n  - the old endpoint stays for one release\n',
  },
  checkout: {
    title: 'Send the gift message copy to design',
    to: '#design',
    draft: 'The gift message field takes 200 characters and shows on the packing slip.',
  },
  expired: { title: 'Renew the staging certificate' },
} as const;
export const HUMAN_ACTION = 'Approved dropping the old cart endpoint after one release';
export const CART_GOAL = 'Removing a coupon updates the cart total';
export const CART_REPORT_START = 'The cart total is now recomputed on the server';

export const PROJECTS = { shop: 'shop', catalog: 'catalog' } as const;

export const WORK_ITEMS = {
  cart: { key: 'SHOP-42', title: 'Cart total ignores a removed coupon' },
  checkout: { key: 'SHOP-51', title: 'Gift message at checkout' },
  invoices: { key: '#12', title: 'Invoices as CSV' },
} as const;

export const PULL_REQUESTS = {
  cart: { number: 7, title: 'Recompute the cart total on the server' },
  invoices: { number: 5, title: 'Export invoices as CSV' },
  shipping: { number: 9, title: 'Shipping rates by weight' },
} as const;

/** The file the cart session changed on its branch. */
export const CHANGED_FILE = 'src/cart.ts';
export const BRANCH = 'feat/cart-coupon';

/**
 * GitHub as the e2e server fakes it (tests/github-stub.ts): the account, its organisation, its
 * repositories as GitHub lists them (the most recently pushed first), and others found by name.
 * Every one is cloned from a bare repository on disk but lighthouse, whose clone fails.
 */
export const GITHUB = {
  login: 'mira-okafor',
  organizations: ['harbour-labs'],
  repositories: [
    {
      owner: 'mira-okafor',
      name: 'pantry',
      private: true,
      pushedHoursAgo: 2,
      description: 'Recipes and the weekly shopping list',
    },
    {
      owner: 'harbour-labs',
      name: 'tide-tables',
      pushedHoursAgo: 26,
      description: 'Tide predictions for the harbour',
    },
    { owner: 'harbour-labs', name: 'buoy-firmware', private: true, pushedHoursAgo: 75 },
    {
      owner: 'harbour-labs',
      name: 'lighthouse',
      pushedHoursAgo: 200,
      description: 'The harbour status page',
    },
    { owner: 'mira-okafor', name: 'dotfiles', pushedHoursAgo: 400 },
  ],
  /** Not the account's: found when pasted. example/shop is the seeded shop's origin. */
  others: [
    { owner: 'octo-garden', name: 'greenhouse', pushedHoursAgo: 30 },
    { owner: 'example', name: 'shop', pushedHoursAgo: 3 },
  ],
  /** The repository whose clone fails: there is none on the fake GitHub to clone. */
  failing: 'lighthouse',
} as const;

/**
 * What the New session dialog's Ticket field finds for the shop beyond its own tickets: issues and
 * pull requests of example/shop on the fake GitHub, and issues of the fake Jira (tests/jira-stub.ts,
 * connected in the store's connections.json). The shop's own tickets (SHOP-42, SHOP-51) suggest
 * its Jira project key, SHOP. A search for "boom" makes the fake Jira fail.
 */
export const TICKET_SEARCH = {
  github: [
    { owner: 'example', name: 'shop', number: 31, title: 'Receipts as PDF', updatedHoursAgo: 4 },
    {
      owner: 'example',
      name: 'shop',
      number: 33,
      title: 'Receipts keep the gift message',
      pull: true,
      updatedHoursAgo: 2,
    },
  ],
  jira: {
    email: 'me@example.com',
    token: 'ATATT3xFfGF0e2eFakeJiraToken0123456789',
    account: 'Mira Okafor',
    issues: [
      {
        key: 'SHOP-77',
        summary: 'Gift cards at checkout',
        status: 'In Progress',
        category: 'indeterminate' as const,
        updatedHoursAgo: 1,
      },
      { key: 'SHOP-78', summary: 'Gift wrap option', updatedHoursAgo: 3 },
      {
        key: 'SHOP-12',
        summary: 'Receipts sent twice',
        status: 'Done',
        category: 'done' as const,
        type: 'Bug',
        updatedHoursAgo: 30,
      },
    ],
  },
} as const;

/**
 * What the shop's tickets board has beyond the issues above (tickets-board.e2e.ts). GitHub's are
 * answered only when the repository's issues are read, not when New session's Ticket field searches
 * (app-server.ts): #31 with a label, the invoices session's #12, open though its pull request is
 * merged, and one closed. The seed keeps an older reading that had `gone`, which GitHub does not have
 * any more. Jira's are the tickets of the cart and checkout sessions: a spec adds them (jira.ts).
 */
export const TICKET_BOARD_SEED = {
  labels: { 31: ['receipts'] },
  github: [
    {
      owner: 'example',
      name: 'shop',
      number: 12,
      title: WORK_ITEMS.invoices.title,
      labels: ['billing'],
      updatedHoursAgo: 20,
    },
    {
      owner: 'example',
      name: 'shop',
      number: 24,
      title: 'Old prices in the footer',
      state: 'CLOSED' as const,
      updatedHoursAgo: 30,
    },
  ],
  gone: { number: 28, title: 'Banner on the front page' },
  jira: [
    {
      key: WORK_ITEMS.cart.key,
      summary: WORK_ITEMS.cart.title,
      status: 'In Progress',
      category: 'indeterminate' as const,
      type: 'Bug',
      updatedHoursAgo: 2,
    },
    { key: WORK_ITEMS.checkout.key, summary: WORK_ITEMS.checkout.title, updatedHoursAgo: 2 },
  ],
} as const;

/**
 * Skills (the Skills page): personal ones in the seeded Claude folder (one reached through a link,
 * one with supporting files, one with no description), the shop's own, and a plugin's. The
 * shipping session used the shop's through the Skill tool; the invoices session typed /csv-export.
 */
export const SKILLS_SEED = {
  notes: {
    name: 'release-notes',
    /** Long enough to be cut in its row on a phone. */
    description:
      'Drafts release notes from the merged pull requests of a version, grouped by area, with a line for each change a user will notice and what to do before upgrading.',
    /** Only in its instructions: found by searching the skills' text. */
    bodyWord: 'marmalade',
    file: 'template.md',
    fileText: '## What changed',
  },
  csv: { name: 'csv-export', description: 'Exports a table of the shop as CSV.' },
  linked: { name: 'tidy-imports', description: 'Sorts and groups import lines.' },
  scratch: { name: 'scratch-pad' },
  review: {
    name: 'pr-review',
    description: 'Reviews a pull request of the shop against its checklist.',
    file: 'checklist.md',
    fileText: 'Weights and prices have units',
  },
  plugin: { name: 'lint-kit', skill: 'fix-lint', description: 'Fixes what the linter reports.' },
} as const;

/**
 * The plugin marketplace Claude Code knows in the seeded Claude folder (a local folder): it offers
 * lint-kit at a newer version than the one installed, and tide-watch, not installed, which brings a
 * skill, a hook and an MCP server.
 */
export const PLUGINS_SEED = {
  market: 'demo-market',
  marketDescription: 'Invented plugins for the end-to-end test',
  installed: { name: 'lint-kit', version: '1.2.0', offered: '1.3.0' },
  offer: {
    name: 'tide-watch',
    description: 'Warns when a session runs past high tide, from the harbour’s tide tables.',
    author: 'Harbour Office',
    skill: 'tide-table',
    skillDescription: 'Reads the day’s tide table for the harbour.',
    hookEvent: 'SessionStart',
    hookCommand: 'tide-watch check --quiet',
    server: 'tides',
    serverCommand: 'tide-server --port 0',
  },
} as const;

/**
 * Routines (the Routines page): a session routine with two past runs whose next run is the next
 * day, a script routine that paused itself after three failed runs, and a session's proposal.
 * The page lists the proposal first, then the paused script, then the session routine.
 */
export const ROUTINES_SEED = {
  review: {
    name: 'Daily review',
    prompt: 'Review yesterday’s merged pull requests and list what needs a follow-up.',
    runs: [
      { outcome: 'done', why: null, hoursAgo: 26, spendUsd: 0.85, workMinutes: 14 },
      {
        outcome: 'limit',
        why: 'Stopped at 60 minutes of work.',
        hoursAgo: 2,
        spendUsd: 2.1,
        workMinutes: 60,
      },
    ],
  },
  backup: {
    name: 'Nightly backup',
    command: './scripts/backup.sh',
    why: 'The command exited with 1.',
    output: 'rsync: connection refused',
  },
  proposal: {
    name: 'Weekly dependency check',
    prompt: 'List the dependencies with a newer major version and what each upgrade would take.',
  },
} as const;

/** What the faked prompt audit finds in Claude Code's own CLAUDE.md (tests/e2e/audit-sdk.ts). */
export const AUDIT_FINDING = {
  problem: 'Two lines say how to indent, one with tabs and one with spaces.',
  change: 'Keep the line that asks for spaces and delete the other.',
};

/**
 * Improvements (docs/improvements.md): the cart session's two new suggestions, the checkout
 * session's repeat of the first (a duplicate of it), the invoices session's withdrawn one and one
 * Vitrine filed itself.
 */
export const SUGGESTIONS = {
  tests: {
    text: 'Run one test file per command, never a whole folder.',
    what: 'Ran the whole tests folder and the machine stalled',
    why: 'Every session that tests hits it',
    target: 'project',
    from: ['owner'],
  },
  skill: {
    text: 'Name the file a rule goes in before writing it.',
    what: 'Wrote the rule into the wrong file',
    why: 'Reviews ask for rules often',
    target: 'skill',
    scope: 'review',
    from: ['failure'],
  },
  withdrawn: {
    text: 'Ask before renaming a column the export reads.',
    what: 'Renamed a column and the export broke',
    why: 'Exports read columns by name',
    target: 'project',
    from: ['failure'],
  },
  vitrine: {
    text: 'Keep subagent briefs under one page.',
    what: 'Three sessions flagged heavy use from long briefs',
    why: 'Long briefs cost every session',
    target: 'global',
    from: ['repeat'],
  },
} as const;

/**
 * A reviewer's batch (docs/improvements.md, "Deciding"): three suggestions it accepted, each with
 * the change it drafted: a plain one from the checkout session, one that weakens a rule from the
 * invoices session (both already have a Suggestions block), and one Vitrine filed. Filed days before the others, so the batch took only
 * these.
 */
export const BATCH = {
  plain: {
    text: 'Say which browser each check used.',
    what: 'A check passed in one browser and failed in another',
    why: 'Every session that checks a page in a browser',
    target: 'global',
    from: ['owner'],
    heading: 'Checks',
    draft: '- Say which browser each check ran in.',
  },
  weakens: {
    text: 'Allow running the suite when the owner asks for it.',
    what: 'Refused to run the suite the owner asked for',
    why: 'Owners ask for a full run before a release',
    target: 'project',
    from: ['owner'],
    heading: 'Tests',
    replaces: '- Never run the whole suite.',
    draft: '- Run the whole suite when the owner asks for it.',
  },
  vitrine: {
    text: 'Name the subagent model in each brief.',
    what: 'Two sessions started subagents on the wrong model',
    why: 'Each brief picks a model',
    target: 'global',
    from: ['repeat'],
    heading: 'Subagents',
    draft: '- Name the subagent model in each brief.',
  },
} as const;

/** To do's entry for the batch, and the approved text the spec edits. */
export const BATCH_TODO = 'Improvements: 3 changes to decide (2 to the global instructions)';
export const BATCH_EDITED = '- Say which browser and version each check ran in.';
