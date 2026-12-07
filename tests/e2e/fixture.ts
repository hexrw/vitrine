// What the seeded store holds, by name: seed.ts writes it, the spec looks for
// it. Plain data with no imports, so the Playwright runner (Node) can load it.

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
export const GROUPS = ['Needs you', 'Working', 'Idle', 'Ended'] as const;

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

export const CHECKOUT_ITEM = 'Gift message field';
export const INVOICE_ITEM = 'Invoice export sample';
/** The invoices session's item that is already in the trash. */
export const TRASHED_ITEM = 'Old export screen';

/** A phrase only the cart session's note holds. */
export const SEARCH_PHRASE = 'marzipan';
export const NOTE_BODY = `Rounding happens once, at checkout. The ${SEARCH_PHRASE} coupon from the demo shop is the one to try.`;

export const OPEN_QUESTION = 'Keep the old checkout endpoint for one release?';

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
