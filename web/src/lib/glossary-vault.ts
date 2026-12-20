// The words of the vault (docs/vault.md, "The page"): the Vault page in each of its states (off,
// first time, locked, unlocked), an entry's sheet, the entry form, the vaults, the record of uses,
// the rows' menu and the palette. One word per thing: the vault is the whole encrypted file, a
// vault (Global or a project's) a group of entries in it, an entry one login, its 2FA secret what
// its 2FA codes come from, a mailbox an entry whose mail Vitrine reads for sessions (docs/mail.md),
// and Uses the record. Loaded with the page and the palette; the column's one word is VAULT_PAGE
// in glossary.ts.
import type { VaultAct, VaultMailboxTestReason, VaultWho } from '@shared/types';

export { VAULT_PAGE } from './glossary';

export const NEW_ENTRY = 'New entry';
export const LOCK_VAULT = 'Lock the vault';
export const IMPORT_ENTRIES = 'Import entries';
export const EXPORT_VAULT = 'Export the vault';
export const NEW_RECOVERY_KEY = 'New recovery key';
export const ADD_MAILBOX = 'Add mailbox';

/** What the palette finds them by. */
export const VAULT_PALETTE_WORDS = {
  page: 'vault passwords logins 2fa totp otp one-time codes secrets credentials keys',
  lock: 'lock vault close secure master password',
  newEntry: 'new entry add login password 2fa totp secret vault',
  import: 'import csv bitwarden vaultwarden 1password logins passwords move in file vault',
  export: 'export backup csv download file move out logins passwords vault',
  recoveryKey: 'new recovery key replace rescue lost master password vault',
  newMailbox:
    'add mailbox mail email e-mail inbox imap gmail icloud fastmail verification codes sign-in links vault',
} as const;

/** What a row's menu, the sheet's buttons and the palette call each action on an entry. */
export type VaultEntryAction =
  | 'open'
  | 'copyUsername'
  | 'copyPassword'
  | 'copyCode'
  | 'edit'
  | 'move'
  | 'uses'
  | 'test'
  | 'delete';

export const ENTRY_ACTIONS: Record<VaultEntryAction, string> = {
  open: 'Open',
  copyUsername: 'Copy user name',
  copyPassword: 'Copy password',
  copyCode: 'Copy 2FA code',
  edit: 'Edit…',
  move: 'Move to',
  uses: 'Uses',
  test: 'Test',
  delete: 'Delete…',
};

/** Why a mailbox's Test did not reach it, in words; `where` is host:port. */
const TEST_REASONS: Record<VaultMailboxTestReason, (where: string) => string> = {
  auth: () =>
    'The server refused the user name and password: check them, and whether the provider needs an app password.',
  connect: (where: string) => `${where} could not be reached: check the server and port.`,
  tls: (where: string) =>
    `The secure connection to ${where} was refused: no TLS on that port, or a certificate that does not check.`,
  timeout: (where: string) => `${where} did not answer in time.`,
  closed: (where: string) => `${where} closed the connection before answering.`,
  protocol: (where: string) => `${where} answered something that is not IMAP as Vitrine reads it.`,
  other: () => 'The mailbox could not be checked.',
  composio: () =>
    'Composio did not read it: check that Composio is on, its key kept and the app connected, in Settings, Composio.',
};

export const VAULT = {
  description:
    'Logins and 2FA secrets in one encrypted file on this Mac, opened with your master password. Every use of an entry is recorded.',

  off: {
    title: 'The vault is off',
    body: 'The vault keeps logins and 2FA secrets in one encrypted file on this Mac, opened only with your master password. It makes the 2FA codes itself and records every use of an entry.',
    open: 'Turn it on in Settings',
  },

  setup: {
    title: 'Set up the vault',
    body: 'Choose a master password. Nobody can recover it: only the recovery key shown next stands in for it.',
    password: 'Master password',
    again: 'Master password again',
    submit: 'Set up the vault',
    working: 'Setting up…',
  },

  /** The strength hint under a new master password. */
  strength: {
    label: 'Strength',
    short: 'Too short: at least 10 characters',
    long: 'Too long: at most 1024 characters',
    weak: 'Weak: longer, or mix words, digits and signs',
    fair: 'Fair: a few more characters make it strong',
    strong: 'Strong',
    mismatch: 'The two passwords differ',
  },

  recovery: {
    title: 'Your recovery key',
    body: 'It opens the vault when the master password is forgotten. It is shown this once: store it somewhere safe, away from this Mac.',
    copy: 'Copy',
    copied: 'Recovery key copied',
    stored: 'I have stored it',
    go: 'Open the vault',
  },

  locked: {
    title: 'The vault is locked',
    field: 'Master password or recovery key',
    submit: 'Unlock',
    working: 'Unlocking…',
    wrong: 'That password or recovery key does not open the vault.',
    lockedItself: 'The vault locked itself.',
    changedOnDisk:
      'The vault’s file changed on disk (a restore, a copy): unlock again to read it as it is now. Nothing was written over it.',
    wait: (s: number) => `Too many wrong tries in a row: wait ${s} s before the next one.`,
  },

  header: {
    lock: LOCK_VAULT,
    changePassword: 'Change master password…',
    import: IMPORT_ENTRIES,
    export: EXPORT_VAULT,
    recoveryKey: NEW_RECOVERY_KEY,
    locksAt: (time: string) => `Locks itself at ${time} unless used`,
    byRecovery: 'Opened with the recovery key: set a new master password.',
  },

  vaults: {
    title: 'Vaults',
    global: 'Every session may use it',
    project: (project: string) => `Sessions of ${project}`,
    count: (n: number) => (n === 1 ? '1 entry' : `${n} entries`),
    newVault: 'New vault for a project…',
    deleteVault: 'Delete this vault…',
    deleteTitle: (name: string) => `Delete the vault ${name}?`,
    deleteBody: 'Only an empty vault can be deleted. Its record of uses stays.',
    deleteConfirm: 'Delete',
    dialogTitle: 'New vault for a project',
    dialogBody: 'Sessions of that project may use its entries, as well as Global.',
    projectLabel: 'Project',
    projectPick: 'Choose a project',
    nameLabel: 'Name',
    noProjects: 'No project yet: a project appears once a session ran in its folder.',
    create: 'Make the vault',
    unknownProject: 'A project no longer known',
  },

  list: {
    search: 'Search by name or site',
    empty: 'No entries in this vault yet.',
    noMatch: (q: string) => `No entry’s name or site holds “${q}”.`,
    has2fa: '2FA',
    count: (shown: number, all: number) =>
      shown === all ? (all === 1 ? '1 entry' : `${all} entries`) : `${shown} of ${all} entries`,
  },

  entry: {
    site: 'Site',
    username: 'User name',
    password: 'Password',
    code: '2FA code',
    notes: 'Notes',
    fields: 'Custom fields',
    vault: 'Vault',
    none: 'None',
    hidden: '••••••••••••',
    reveal: 'Reveal',
    hide: 'Hide',
    copy: 'Copy',
    copied: (what: string) => `${what} copied`,
    hidesIn: (s: number) => `Hides again in ${s} s`,
    secondsLeft: (s: number) => (s === 1 ? '1 second left' : `${s} seconds left`),
    added: (who: string, when: string) => `Added by ${who}, ${when}`,
  },

  form: {
    titleNew: NEW_ENTRY,
    titleEdit: (name: string) => `Edit ${name}`,
    name: 'Name',
    site: 'Site',
    sitePlaceholder: 'example.com',
    username: 'User name',
    password: 'Password',
    keep: 'Unchanged unless you type a new one',
    generate: 'Generate',
    totp: '2FA secret',
    totpHint: 'The setup key (base32) or an otpauth:// address.',
    removeTotp: 'Remove the 2FA secret',
    removePassword: 'Remove the password',
    notes: 'Notes',
    notesKeep: 'Unchanged unless you write new ones',
    removeNotes: 'Remove the notes',
    vault: 'Vault',
    add: 'Add entry',
    save: 'Save',
    cancel: 'Cancel',
    working: 'Saving…',
  },

  /** The form's checks; the 2FA ones say what the server says (src/core/vault/totp.ts). */
  check: {
    name: 'A name is needed.',
    base32: 'The 2FA secret is not base32 (the letters A to Z and the digits 2 to 7).',
    unreadable: 'That otpauth:// address cannot be read.',
    hotp: 'Only time-based codes (otpauth://totp/) are supported.',
    noSecret: 'The otpauth:// address has no secret.',
    algorithm: 'The 2FA algorithm is SHA1, SHA256 or SHA512.',
    digits: 'A 2FA code has 6 or 8 digits.',
    period: 'A 2FA period is 1 to 300 seconds.',
  },

  password: {
    title: 'Change master password',
    body: 'The recovery key stays the same.',
    current: 'Current master password or recovery key',
    next: 'New master password',
    again: 'New master password again',
    submit: 'Change',
    done: 'Master password changed',
  },

  /** Import entries: the file, its preview and the import. */
  importing: {
    title: IMPORT_ENTRIES,
    body: 'A CSV export of Bitwarden (or Vaultwarden) or 1Password, a CSV with name, url, username, password, totp and notes columns, or a file this vault exported. It is read in this page; nothing is sent until you import.',
    file: 'File',
    filePassword: 'The exported file’s password',
    open: 'Open the file',
    opening: 'Opening…',
    target: 'Into the vault',
    format: {
      bitwarden: 'Bitwarden or Vaultwarden CSV',
      '1password': '1Password CSV',
      generic: 'CSV with name, url, username, password, totp, notes',
      vitrine: 'A file this vault exported',
    },
    found: (n: number) => (n === 1 ? '1 entry to import' : `${n} entries to import`),
    withTotp: (n: number) => (n === 1 ? '1 with a 2FA secret' : `${n} with a 2FA secret`),
    duplicates: (n: number) =>
      n === 1
        ? '1 is in that vault already (same name and site): skipped'
        : `${n} are in that vault already (same name and site): skipped`,
    duplicatesAdded: (n: number) =>
      n === 1
        ? '1 is in that vault already (same name and site): imported too'
        : `${n} are in that vault already (same name and site): imported too`,
    addDuplicates: 'Import those too',
    /** The preview's list of the entries Import adds: names and sites only. */
    list: 'Entries to import',
    /** Beside a listed entry that is in the vault already and is imported too. */
    duplicate: 'in the vault already',
    notesSkipped: (n: number) =>
      n === 1
        ? '1 secure note skipped: the vault keeps logins'
        : `${n} secure notes skipped: the vault keeps logins`,
    problems: (n: number) => (n === 1 ? '1 row cannot be read' : `${n} rows cannot be read`),
    at: (line: number, entries: boolean) => (entries ? `Entry ${line}` : `Line ${line}`),
    submit: (n: number) => (n === 1 ? 'Import 1 entry' : `Import ${n} entries`),
    working: (done: number, all: number) => `Importing… ${done} of ${all}`,
    cancel: 'Cancel',
    done: (n: number, vault: string) =>
      n === 1 ? `1 entry imported into ${vault}` : `${n} entries imported into ${vault}`,
    partly: (n: number) => `${n} imported before the import stopped: the rest were not added.`,
  },

  /** Why an import row cannot be read (vault-import.ts). */
  importProblem: {
    header:
      'The first line names no columns this page knows: Bitwarden’s, 1Password’s, or name, url, username, password, totp and notes.',
    unclosed: 'A quoted field is not closed before the end of the file.',
    noName: 'No name and no site.',
    notLogin: (type: string) => `A Bitwarden ${type}, not a login.`,
    tooLong: (what: string) => `The ${what} is longer than the vault takes.`,
    tooManyFields: 'More than 50 custom fields.',
    empty: 'The file holds no rows.',
    notCsv: 'Not a CSV file nor a file this vault exported.',
  },

  exporting: {
    title: EXPORT_VAULT,
    body: 'Every entry of every vault, with its values. Your master password again, then the kind of file.',
    kind: 'Kind of file',
    vitrine: 'Encrypted file',
    vitrineHint:
      'The vault’s own format, sealed with a password you choose now: Import entries on another Vitrine opens it with that password.',
    csv: 'Plain CSV',
    csvHint:
      'name, url, username, password, totp, notes, fields, vault: for another password manager. Not protected at all.',
    master: 'Master password',
    filePassword: 'The file’s password',
    filePasswordAgain: 'The file’s password again',
    submit: 'Export',
    working: 'Exporting…',
    cancel: 'Cancel',
    plainTitle: 'Write every password in the clear?',
    plainBody:
      'The CSV file is not protected: anyone or anything that reads it (a synced folder, a backup, another app) has every password, 2FA secret and note in it. Delete it as soon as it is imported elsewhere.',
    plainConfirm: 'Export the plain CSV',
    done: (n: number) => (n === 1 ? '1 entry exported' : `${n} entries exported`),
  },

  newKey: {
    title: NEW_RECOVERY_KEY,
    body: 'A new recovery key replaces the current one, which stops opening the vault. The master password stays as it is.',
    master: 'Master password',
    submit: 'Make a new recovery key',
    working: 'Making…',
    cancel: 'Cancel',
  },

  remove: {
    title: (name: string) => `Delete ${name}?`,
    body: 'Its password, 2FA secret and notes go for good. The record of its uses stays.',
    confirm: 'Delete',
    cancel: 'Cancel',
  },

  /** Adding, testing and showing a mailbox (docs/mail.md, "The owner's side"). */
  mailbox: {
    kind: 'Mailbox',
    titleNew: ADD_MAILBOX,
    titleEdit: (name: string) => `Edit ${name}`,
    body: 'Sessions read its mail through Vitrine, never with its password: every folder and every mail, whole, nothing ever sent, moved, deleted or marked read.',
    address: 'Address',
    addressPlaceholder: 'name@example.com',
    name: 'Name',
    server: 'Mail server',
    serverPlaceholder: 'imap.example.com',
    port: 'Port',
    presetServer: (provider: string, host: string, port: number) =>
      `${provider}: ${host}, port ${port}, over TLS.`,
    otherServer: 'Use another server',
    presetAgain: (provider: string) => `Use ${provider}’s server`,
    unknownServer:
      'No preset for this domain: give its IMAP server and port (TLS from the first byte, usually 993).',
    username: 'User name',
    usernameHint: 'The address unless the provider says otherwise.',
    password: 'Password',
    passwordHint: 'An app password where the provider has them, else the account’s own.',
    help: (provider: string) => `${provider}’s help on passwords for mail apps`,
    notYet: (provider: string, why: string) => `${provider} cannot be added yet. ${why}`,
    through: 'Read it',
    throughImap: 'With a password (IMAP)',
    throughComposio: 'Through Composio',
    throughHint:
      'Through Composio, Vitrine reads it with the connected app’s read-only tools: no password here, INBOX only.',
    account: 'Connected account',
    composioOff: (provider: string) =>
      `To read ${provider} through Composio, turn Composio on and connect ${provider} in Settings, Composio first.`,
    composioConnect: (provider: string) =>
      `To read ${provider} through Composio, connect ${provider} in Settings, Composio first.`,
    vault: 'Vault',
    scopeGlobal: 'Every session may read all mail in this mailbox, password-reset links included.',
    scopeProject: (project: string) =>
      `Sessions of ${project} may read all mail in this mailbox, password-reset links included.`,
    test: 'Test',
    testing: 'Testing…',
    add: 'Add mailbox',
    save: 'Save',
    cancel: 'Cancel',
    working: 'Saving…',
    reached: (folders: number, newest: string | null) =>
      `Reached: ${folders === 1 ? '1 folder' : `${folders} folders`}, ${
        newest ? `the newest mail arrived ${newest}` : 'nothing in the inbox'
      }.`,
    /** Why a Test did not reach it; `where` is host:port. */
    reason: TEST_REASONS,
    staysHere:
      'Sessions cannot get this password through vitrine vault get or run: Vitrine signs in for them and reads only.',
    uses: 'Mail read',
    settingOff: 'Mailboxes can be added now; sessions cannot read them until Mailboxes is on.',
    settingSwitch: 'Let sessions read mailboxes',
    settingOn: 'Sessions may now read the mailboxes in reach',
    settingOffSaved: 'Sessions no longer read mailboxes',
  },

  /** The record's detail of a mail act: which kind of read (docs/mail.md, "The record"). */
  mailReads: {
    folders: 'listed the folders',
    list: 'listed mails',
    search: 'searched',
    read: 'read a mail',
    code: 'looked for a code',
    link: 'looked for a link',
    test: 'tested',
  } as Readonly<Record<string, string>>,

  /** The mailbox dialog's checks; the server checks the same (src/core/vault/contents.ts). */
  mailboxCheck: {
    address: 'An address is needed.',
    notAddress: 'That is not an e-mail address.',
    host: 'No preset for this domain: give its mail server.',
    badHost: 'The mail server is a host name, such as imap.example.com.',
    port: 'The port is a whole number from 1 to 65535.',
    password: 'The password is needed: an app password or the account’s own.',
    account: 'Choose the connected account to read.',
  },

  /** Why a menu entry cannot run now. */
  menu: {
    noUsername: 'It has no user name',
    noPassword: 'It has no password',
    noCode: 'It has no 2FA secret',
    noOtherVault: 'No other vault: make one for a project first',
  },

  uses: {
    title: 'Uses',
    ofVault: 'Uses of the whole vault',
    empty: 'Nothing recorded yet.',
    refused: 'refused',
    session: 'Open the session',
  },

  toast: {
    added: (name: string) => `${name} added`,
    saved: (name: string) => `${name} saved`,
    moved: (name: string, vault: string) => `${name} moved to ${vault}`,
    deleted: (name: string) => `${name} deleted`,
    locked: 'The vault is locked',
    vaultMade: (name: string) => `Vault ${name} made`,
    vaultDeleted: (name: string) => `Vault ${name} deleted`,
  },

  failed: {
    load: 'The vault could not be read',
    setup: 'The vault could not be set up',
    unlock: 'The vault could not be unlocked',
    lock: 'The vault could not be locked',
    save: 'The entry could not be saved',
    move: 'The entry could not be moved',
    remove: 'The entry could not be deleted',
    reveal: 'The value could not be shown',
    copy: 'The browser refused the clipboard',
    code: 'The 2FA code could not be made',
    password: 'The master password could not be changed',
    vault: 'The vault could not be changed',
    import: 'The entries could not be imported',
    open: 'The file could not be read',
    export: 'The vault could not be exported',
    recoveryKey: 'No new recovery key was made',
    test: 'The mailbox could not be tested',
    setting: 'The setting could not be changed',
  },
} as const;

/** Who did it, in the record. */
export const VAULT_WHO: Record<VaultWho, string> = {
  page: 'This page',
  session: 'A session',
  vitrine: 'Vitrine',
  shell: 'A command outside a session',
};

/** What was done, in the record. */
export const VAULT_ACTS: Record<VaultAct, string> = {
  setup: 'Set up the vault',
  unlock: 'Unlocked',
  lock: 'Locked',
  password: 'Changed the master password',
  reveal: 'Revealed',
  code: 'Made a 2FA code',
  add: 'Added',
  change: 'Changed',
  move: 'Moved',
  delete: 'Deleted',
  'vault-add': 'Made a vault',
  'vault-change': 'Changed a vault',
  'vault-delete': 'Deleted a vault',
  listed: 'Listed or searched entries',
  run: 'Handed to a program',
  access: 'Looked for a login or a tool',
  export: 'Exported',
  import: 'Opened an exported file',
  'recovery-key': 'Made a new recovery key',
  mail: 'Read mail',
};

/**
 * The record's detail, word by word: what unlocked it, why it locked, which field was used or
 * changed. A word not listed shows as it is.
 */
export const VAULT_DETAIL: Readonly<Record<string, string>> = {
  password: 'password',
  recovery: 'recovery key',
  owner: 'by hand',
  idle: 'unused for a while',
  sleep: 'the Mac slept',
  off: 'the setting went off',
  stop: 'Vitrine stopped',
  changed: 'its file changed on disk',
  import: 'imported',
  name: 'name',
  site: 'site',
  username: 'user name',
  totp: '2FA secret',
  notes: 'notes',
  fields: 'custom fields',
  vaultId: 'vault',
  field: 'custom field',
};

/** The vault page's Vaultwarden part (docs/vault.md, "Vaultwarden"): accesses, read-only. */
export const VAULTWARDEN = {
  title: 'Vaultwarden',
  intro:
    'Logins kept in a Vaultwarden or Bitwarden account, read through the bw command. Sessions find and use them like the vault’s own entries; Vitrine never changes anything there.',
  add: 'Add Vaultwarden access',
  addTitle: 'Add a Vaultwarden access',
  addBody:
    'Vitrine logs in with the account’s personal API key (the account’s settings, Security, Keys, View API key) and unlocks with its master password. All three are kept sealed in this vault, and used only while it is unlocked.',
  name: 'Name',
  namePlaceholder: 'Home server',
  url: 'Server address',
  urlPlaceholder: 'https://vault.example.com',
  clientId: 'Client id',
  clientSecret: 'Client secret',
  password: 'Master password',
  scope: 'Who may use it',
  everySession: 'Every session',
  projectScope: (project: string) => `Sessions of ${project}`,
  save: 'Add',
  cancel: 'Cancel',
  test: 'Test',
  sync: 'Sync now',
  entries: 'Entries',
  hideEntries: 'Hide entries',
  remove: 'Remove…',
  removeTitle: (name: string) => `Remove the Vaultwarden access “${name}”?`,
  removeBody:
    'Vitrine logs out of the account and deletes its own copy of the bw data. Nothing in Vaultwarden changes; sessions stop finding its entries.',
  removeConfirm: 'Remove',
  none: 'No Vaultwarden access yet.',
  lastSync: (when: string) => `Last sync ${when}`,
  neverSynced: 'Not synced since Vitrine started',
  counts: (items: number, withCode: number) =>
    `${items} ${items === 1 ? 'item' : 'items'}, ${withCode} with a one-time code`,
  tested: (items: number, withCode: number) =>
    `Reached: ${items} ${items === 1 ? 'item' : 'items'}, ${withCode} with a one-time code.`,
  kept: 'Kept in Vaultwarden',
  readOnly: 'Read-only here: change it in Vaultwarden.',
  has2fa: '2FA',
  noEntries: 'No entries in this account.',
  added: (name: string) => `Added the Vaultwarden access “${name}”`,
  removed: (name: string) => `Removed the Vaultwarden access “${name}”`,
  bwMissing:
    'The bw command was not found. Install it (brew install bitwarden-cli, or npm install -g @bitwarden/cli), or set its path in Settings, Vault.',
  bwTooOld: (version: string, min: string) =>
    `This bw is version ${version}; Vitrine needs ${min} or newer. Update it (brew upgrade bitwarden-cli).`,
  bwFound: (path: string, version: string) => `bw ${version} at ${path}`,
  failed: {
    add: 'Could not add the access',
    check: 'Could not reach the access',
    remove: 'Could not remove the access',
  },
  problems: {
    name: 'Give it a name.',
    url: 'The server address is a full address, such as https://vault.example.com.',
    clientId: 'Paste the client id (it starts with user.).',
    clientSecret: 'Paste the client secret.',
    password: 'Type the account’s master password.',
    orgKey:
      'This is an organization’s API key: Vitrine logs in with the account’s personal one (it starts with user.).',
  },
  failure: {
    missing: 'The bw command was not found.',
    'too-old': 'The bw command is too old.',
    'wrong-key': 'The server refused the API key: check the client id and secret.',
    'wrong-password': 'The server refused the master password.',
    unreachable: 'The server could not be reached: check its address and the network.',
    'two-step':
      'The server asked for a second login step. Vitrine logs in with the API key, which needs none: use the account’s personal API key.',
    timeout: 'bw did not answer in time.',
    'not-found': 'The item is no longer in the account.',
    other: 'bw failed.',
  },
} as const;
