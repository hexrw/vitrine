// Linked computers' words (docs/computers.md): Settings' Computers group, the rows of another
// computer's sessions, and the palette's entries. What the server refuses, and why a computer
// cannot be reached, comes from the server in a sentence of its own. "This Mac" is the computer
// Vitrine runs on; the other one is never called a Mac.
import type { ComputerLevel, LinkedComputerState, MachineKind } from '@shared/types';

/** What a computer is, after its name. */
const KIND: Readonly<Record<MachineKind, string>> = {
  own: 'your own computer',
  server: 'a server',
};

export const COMPUTERS = {
  title: 'Computers',
  about:
    'Link this Mac with another computer that runs Vitrine, such as a server, and see here what its sessions are doing, live. A link only looks until you let it do more, and each session stays on its own computer and opens there.',
  /** On a paired device, which may end a link and make none. */
  aboutDevice:
    'The computers linked with the Mac this device is paired with. They are linked only on the Mac itself; a link can be ended here too.',

  // This computer, as the others see it.
  self: 'This Mac',
  seenAs: (name: string, kind: MachineKind | null) =>
    kind
      ? `Other computers see it as ${name}, ${KIND[kind]}.`
      : `Other computers see it as ${name}.`,
  notReached: 'No other computer can reach it while remote access is off.',
  openRemote: 'Open Remote access',

  // Letting another one in.
  letIn: 'Let another computer in',
  letInHint:
    'Makes a code to type on the other computer, in its Settings under Computers. That computer then sees the titles and the states of the sessions here. The link lets it read no conversation, answer nothing and change nothing, until you let it do more under Linked computers.',
  letInNeedsOn: 'Turn remote access on first: without it no other computer can reach this Mac.',
  makeCode: 'Make a code',
  newCode: 'New code',
  typeCode: 'Type this code on the other computer within 5 minutes:',
  typeAddress: 'With this address:',
  mayLook: 'It may: Look at the sessions here.',
  left: (time: string) => `${time} left`,
  /** Ran out, replaced by one made on another page, or worn out by wrong tries. */
  codeOver: 'That code works no more.',
  codeUsed: (name: string) => `The code was used: ${name} is linked.`,

  // Linking with one that let this one in.
  link: 'Link a computer',
  linkHint:
    'Its address, which it shows in its Settings under Remote access, and the code it makes there under Let another computer in.',
  /** A machine the private network knows by a tag has no login, and is refused before its code is read. */
  linkTagged:
    'A server must be signed in to your private network as you. One signed in with a tag instead cannot be linked yet.',
  address: 'Address',
  addressPlaceholder: 'https://server.example',
  code: 'Code',
  codePlaceholder: '____-____',
  linkButton: 'Link',
  linking: 'Linking…',
  linkingHint: 'The two computers try to reach each other. This can take 20 seconds.',
  linkFailed: 'The computers were not linked',
  linked: (name: string) => `Linked with ${name}`,
  bothWays: 'You see its sessions here, and it sees yours.',
  oneWayOff: 'You see its sessions here. It cannot reach this Mac: remote access is off here.',
  oneWay: 'You see its sessions here. It could not reach this Mac, so it does not see yours.',

  // The linked ones.
  linkedOnes: 'Linked computers',
  linkedOnesHint:
    'Each linked computer, whether it can be reached now, what it may do here, and its sessions. One that asks nothing for 30 days is let in no more.',
  none: 'No computer is linked.',
  /** A linked computer's state in a word or two. */
  state: {
    live: 'Live',
    connecting: 'Connecting…',
    away: 'Away',
    refused: 'Refused',
    inward: 'One way',
  } satisfies Record<LinkedComputerState, string>,
  line: {
    /** It sees this one's sessions too. */
    live: 'You see its sessions here, and it sees yours.',
    /** It cannot reach this one, so the link goes one way. */
    liveOneWay:
      'You see its sessions here. It does not see yours, as it cannot reach this Mac: turn remote access on here and link the two again.',
    connecting: 'Asking it for its sessions.',
    away: 'It cannot be reached.',
    refused: 'It does not let this Mac in.',
    inward:
      'It sees the sessions here. This Mac cannot reach it: turn remote access on there, let this computer in, and link it here.',
  } satisfies Record<LinkedComputerState | 'liveOneWay', string>,
  lastSeen: (when: string) => `Last seen ${when}.`,
  neverSeen: 'Not seen yet.',
  linkedOn: (kind: MachineKind, when: string) =>
    `${kind === 'server' ? 'A server' : 'Your own computer'}, linked ${when}`,
  notRead: 'The linked computers could not be read. Reload the page to try again.',
  /** What it may do here, by the level this computer gave it; a full stop or a date follows. */
  may: {
    look: 'It may look at the sessions here',
    work: 'It may read the sessions here, answer and prompt them, use their terminals and stop them',
    host: 'It may read the sessions here, answer and prompt them, use their terminals, stop them and start new ones',
  } satisfies Record<ComputerLevel, string>,
  mayUntil: (may: string, when: string) =>
    `${may}, until ${when} unless it asks again before then.`,
  mayNothing: 'It may do nothing here.',

  // What it may do here, chosen on this computer.
  level: 'What it may do here',
  levels: {
    look: { name: 'Look', does: 'See which sessions are here and what waits' },
    work: {
      name: 'Work',
      does: 'Read and answer the sessions here, and type into them: a prompt makes Claude run things, so this is close to a shell on this computer',
    },
    host: { name: 'Host', does: 'Also start sessions here and receive a moved one' },
  } satisfies Record<ComputerLevel, { name: string; does: string }>,
  letInUntil: (when: string) => `Let in until ${when} unless it asks again before then.`,
  raiseTitle: (name: string, level: string) => `Let ${name} do more here: ${level}?`,
  raise: (level: string) => `Allow ${level}`,
  levelFailed: 'What it may do here was not changed',

  // Ending a link.
  end: 'End the link',
  endTitle: (name: string) => `End the link with ${name}?`,
  /** What stops, by what the link did. */
  endBody: {
    both: 'Its sessions are no longer shown here, and it no longer sees the sessions here.',
    out: 'Its sessions are no longer shown here.',
    in: 'It no longer sees the sessions here.',
  },
  endRest:
    'No session stops, on either computer. To link the two again, make a new code on one of them.',
  cancel: 'Cancel',
  ended: (name: string) => `The link with ${name} is ended`,
  notTold: 'It could not be told: end the link there too, in its Settings under Computers.',

  // Its sessions.
  sessions: 'Sessions there now',
  sessionsAsOf: (when: string) => `Sessions there, last seen ${when}`,
  sessionsHint: (name: string) =>
    `A session opens on ${name}, in a new tab. The first time, pair this browser there as a device.`,
  noSessions: 'No session there.',
  notHeard: 'Its sessions have not been read yet.',
  sessionEnded: 'Ended',
  opensOn: (title: string, name: string) => `${title}, opens on ${name} in a new tab`,
  showAll: (n: number) => `Show all ${n}`,
  showFewer: 'Show fewer',

  // What crossed the link.
  records: 'What crossed the link',
  noRecords: 'Nothing yet.',
  direction: { in: 'it asked here:', out: 'asked there:' },

  // The Computer filter of a list that holds several computers' sessions.
  filter: 'Computer',
  filterAll: 'All computers',
} as const;

/** The palette's entries: Settings at Computers, and the two halves of linking there. */
export const COMPUTERS_PALETTE = {
  open: {
    id: 'computers',
    label: COMPUTERS.title,
    words: 'linked link server second machine laptop pair sessions settings',
    search: { group: 'computers' },
  },
  link: {
    id: 'computer-link',
    label: COMPUTERS.link,
    words: 'server pair connect add address code machine laptop settings',
    search: { group: 'computers' },
  },
  letIn: {
    id: 'computer-let-in',
    label: COMPUTERS.letIn,
    words: 'link server pair code machine laptop settings',
    search: { group: 'computers' },
  },
} as const;

/**
 * The words each of the group's rows is found by in the Settings page's search; the group's own are
 * the first row's. Not those of Remote access: a link to that group searches for its name, and is
 * to find it alone.
 */
export const COMPUTERS_ROWS = {
  self: `${COMPUTERS.self} ${COMPUTERS.title} ${COMPUTERS.about} link linked pair machine laptop second name`,
  letIn: `${COMPUTERS.letIn} ${COMPUTERS.letInHint} link pair server machine`,
  link: `${COMPUTERS.link} ${COMPUTERS.address} ${COMPUTERS.code} pair connect add server machine`,
  linked: `${COMPUTERS.linkedOnes} ${COMPUTERS.linkedOnesHint} ${COMPUTERS.end} ${COMPUTERS.level} level ${Object.values(
    COMPUTERS.levels,
  )
    .map((level) => `${level.name} ${level.does}`)
    .join(' ')} move server machine`,
} as const;

export const COMPUTERS_WORDS: readonly string[] = Object.values(COMPUTERS_ROWS);
