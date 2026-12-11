// The glossary's part for the Skills page: where a skill comes from, how the list is ordered and
// filtered, what a skill's page says of it, and the hints. Kept apart from glossary.ts because only
// the Skills page shows them, so the board's first load does not carry them. The same rule holds:
// one label per concept, taken from here. "Skill" also covers the older commands/ files, which the
// page calls commands where the two differ.
import type {
  PluginOrigin,
  SkillFieldValue,
  SkillProblemKind,
  SkillRefusal,
  SkillSourceKind,
} from '@shared/types';
import { SKILLS_ABOUT, SKILLS_PAGE } from './glossary';

export { SKILLS_ABOUT, SKILLS_PAGE };

const plural = (n: number, one: string, many: string) =>
  `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

/** Where skills come from, as a group heading or a filter names it. */
export const SOURCE_KIND: Record<SkillSourceKind, string> = {
  managed: 'Managed',
  personal: 'Personal',
  synced: 'From claude.ai',
  project: 'Project',
  plugin: 'Plugin',
};
/** What each kind of source is, in a sentence. */
export const SOURCE_ABOUT: Record<SkillSourceKind, string> = {
  managed: 'Set by your organisation for every session on this machine.',
  personal: 'Yours, in every session on this machine.',
  synced: 'Turned on for your claude.ai account.',
  project: 'Loaded in sessions that run in this project.',
  plugin: 'Installed with a plugin; started as plugin:skill.',
};

export const SKILLS = {
  page: SKILLS_PAGE,
  about: SKILLS_ABOUT,
  list: 'Skills found',
  count: (n: number) => plural(n, 'skill', 'skills'),

  // The list's controls.
  filterLabel: 'Filter the skills',
  filterPlaceholder: 'Name, description or text',
  shown: (shown: number, total: number) => `${shown} of ${total}`,
  filters: 'Filters',
  filtersCount: (n: number) => (n > 0 ? `Filters, ${n} on` : 'Filters'),
  sources: 'Sources',
  withHints: 'With hints only',
  offOnly: 'Turned off only',
  removeFilter: (label: string) => `Remove the filter ${label}`,
  clearFilters: 'Clear filters',
  viewOptions: 'View',
  groupBy: 'Group',
  group: { source: 'By source', none: 'One list' },
  orderBy: 'Order',
  order: { name: 'Name', used: 'Last used', uses: 'Most used', changed: 'Last changed' },
  collapseAll: 'Collapse every group',
  expandAll: 'Expand every group',
  noMatch: 'No skill matches these filters.',
  searchingText: 'Looking in the skills’ text too…',
  resizeList: 'Resize the list',
  resizeListHint: 'Drag to resize; double-click for the default width',

  // Nothing found at all.
  noneTitle: 'No skills yet',
  noneBody:
    'Claude Code reads skills from your Claude folder’s skills/, from each project’s .claude/skills/ and from installed plugins. None of them holds one on this machine.',
  pickOne: 'Choose a skill to see what it says, where it lives and who used it.',
  pickTitle: 'No skill open',
  goneTitle: 'This skill is not here any more',
  goneBody: 'Its folder moved or was removed since the list was read.',
  back: 'Back to the skills',

  // The summary over the list.
  summary: 'Skills on this machine',
  overview: 'All skills at a glance',
  /** The open skill's pane, as a screen reader names it (a source may share the skill's name). */
  pane: (name: string) => `Skill ${name}`,
  everySession: 'In every session',
  listing: (chars: number, skills: number) =>
    `${plural(chars, 'character', 'characters')} of descriptions from ${plural(skills, 'skill', 'skills')}, about ${plural(Math.round(chars / 4), 'token', 'tokens')}`,
  listingNote:
    'Claude Code puts each skill’s description in every session’s context so Claude knows when to use it. Project skills add theirs only in their project; skills turned off add none.',
  hints: (n: number) => plural(n, 'hint', 'hints'),
  hintsShow: 'Show the skills with hints',
  hintsAll: 'Show every skill',
  noHints: 'No hints',
  coverage: (read: number, total: number) =>
    `Uses are counted from the transcripts Vitrine has read: ${read.toLocaleString('en')} of ${plural(total, 'session', 'sessions')}.`,
  coverageWaiting: (read: number, total: number) =>
    `Skills not used in 30 days are pointed out once those days’ sessions have been read: ${read.toLocaleString('en')} of ${total.toLocaleString('en')} so far. Vitrine reads them while a page is open.`,

  // A row.
  uses: (n: number) => plural(n, 'use', 'uses'),
  neverUsed: 'Not used',
  lastUsed: (when: string) => `Last used ${when}`,
  lastUsedInline: (when: string) => `last used ${when}`,
  hintCount: (n: number) => plural(n, 'hint', 'hints'),
  vitrineMark: 'Installed by Vitrine',
  command: 'Command',

  // One skill.
  description: 'Description',
  whenToUse: 'When to use',
  fallbackNote: 'No description: Claude reads the first line of the instructions instead.',
  invokedAs: 'Started with',
  source: 'Source',
  format: { skill: 'Skill (a folder with SKILL.md)', command: 'Command (the older single file)' },
  formatLabel: 'Format',
  folder: 'Folder',
  file: 'File',
  livesIn: 'Lives in',
  linkNote: 'The folder Claude Code reads is a link to this one.',
  copyPath: 'Copy the path',
  repository: 'Git repository',
  noRepository: 'Not in a git repository',
  vitrine: 'Managed by Vitrine, replaced on deploy',
  vitrineNote:
    'A link into Vitrine’s own skills folder: a change made here is lost at the next deploy.',
  copies: 'Also in',
  copiesNote: 'Other checkouts of the project hold the same skill.',
  changed: 'Last changed',
  size: 'Size',
  claudeStarts: 'Claude may start it',
  claudeStartsNo: 'Only you start it',
  inMenu: 'In the / menu',
  inMenuNo: 'Hidden from the / menu',
  listingChars: 'In the listing',
  listingCharsValue: (n: number) => (n > 0 ? plural(n, 'character', 'characters') : 'Not listed'),
  plugin: 'Plugin',
  pluginVersion: (v: string | null) => (v ? `version ${v}` : 'no version'),
  pluginOff: 'Turned off in Claude Code’s settings: its skills do not load.',
  pluginUnset:
    'No settings file turns it on, and Claude Code leaves such a plugin off: its skills do not load.',
  installs: (n: number) => plural(n, 'install', 'installs'),
  fields: 'Fields',
  fieldUnknown: 'Claude Code does not read this field',
  fieldYes: 'Yes',
  fieldNo: 'No',
  fieldEmpty: 'Empty',
  raw: 'The file as written',
  rawShow: 'Show the file as written',
  rawHide: 'Hide the file',
  instructions: 'Instructions',
  noInstructions: 'The file has no instructions after its fields.',
  files: 'Files',
  filesCut: 'More files than the list shows.',
  fileOutside: 'Links out of the folder; not read',
  fileOpen: (path: string) => `Show ${path}`,
  fileBinary: 'Not text: not shown.',
  fileTooLarge: (size: string) => `${size}: too large to show here.`,
  fileClose: 'Close the file',
  usage: 'Usage',
  usageLine: (uses: number, sessions: number) =>
    `${plural(uses, 'use', 'uses')} in ${plural(sessions, 'session', 'sessions')}`,
  usageNone: 'Not used in the sessions Vitrine has read.',
  usedBy: 'Sessions that used it',
  via: { tool: 'by Claude', command: 'as a / command' },
  usedTimes: (n: number) => plural(n, 'time', 'times'),
  hintsTitle: 'Worth a look',
  openOther: (name: string) => `Open ${name}`,

  // Turning a skill off and on: a Claude Code setting.
  offMark: 'Off',
  switchOn: 'On',
  switchOff: 'Off',
  switchLabel: (name: string) => `${name} turned on`,
  pluginSwitchLabel: (plugin: string) => `Plugin ${plugin} turned on`,
  turnOff: (name: string) => `Turn ${name} off`,
  turnOn: (name: string) => `Turn ${name} on`,
  turnPluginOff: (plugin: string) => `Turn the plugin ${plugin} off`,
  turnPluginOn: (plugin: string) => `Turn the plugin ${plugin} on`,
  state: {
    on: 'Claude sees it, and you start it with /.',
    off: 'Turned off: Claude does not see it, and / does not offer it.',
    pluginOff: 'Its plugin is turned off: none of the plugin’s skills load.',
    nameOnly: 'Claude sees its name only, without the description.',
    menuOnly: 'Claude does not see it; you can still start it with /.',
  },
  switchFact: 'Turned off and on in',
  switchKey: (key: string, setting: 'skillOverrides' | 'enabledPlugins') => `${setting} → ${key}`,
  switchPlugin: (plugin: string, n: number) =>
    `With its plugin, ${plugin}: the switch turns all ${plural(n, 'skill', 'skills')} of it off or on.`,
  switchWhenSkill:
    'New sessions follow it at once; running sessions pick it up as Claude Code reloads its settings files when they change.',
  switchWhenPlugin: 'New sessions follow it; a running session needs /reload-plugins.',
  switchLocked: 'Your organisation’s managed settings decide this one.',
  switchNotIgnored:
    'None of the repository’s ignore files name this file, so git may list it as a new file.',
  switchNone: {
    managed: 'Your organisation’s managed settings put it here; they decide whether it loads.',
    synced: 'Turned off and on for your claude.ai account, on claude.ai.',
    other: 'Not turned off and on from here.',
  },
  turnedOff: (name: string) => `${name} turned off`,
  turnedOn: (name: string) => `${name} turned on`,
  pluginTurnedOff: (plugin: string) => `Plugin ${plugin} turned off`,
  pluginTurnedOn: (plugin: string) => `Plugin ${plugin} turned on`,
  writtenTo: (file: string) => `Written to ${file}.`,
  switchFailed: 'Could not change the switch',
  undo: 'Undo',

  // Copy, move, delete.
  actions: (name: string) => `Actions for ${name}`,
  copyTo: 'Copy to…',
  moveTo: 'Move to…',
  deleteSkill: 'Delete…',
  /** A row's menu, while what the skill allows is read. */
  checkingActions: 'Checking what this skill allows…',
  copyTitle: (name: string) => `Copy ${name}`,
  moveTitle: (name: string) => `Move ${name}`,
  copyAbout: 'A copy of its folder goes to the place you choose; this one stays.',
  moveAbout:
    'Its folder goes to the place you choose; sessions there load it, sessions here no longer do.',
  destination: 'To',
  checkout: 'Checkout',
  mainCheckout: 'main checkout',
  worktree: 'worktree',
  fromPath: 'From',
  toPath: 'To',
  planning: 'Checking the destination…',
  linkCopy: (target: string) => `It is a link to ${target}: the copy holds what that folder holds.`,
  linkMove: (target: string) =>
    `It is a link to ${target}: the link moves, and that folder stays where it is.`,
  uncommitted: (repo: string) =>
    `Shows in ${repo} as an uncommitted change; Vitrine runs no git command.`,
  copiesStay: 'Other checkouts of the project keep their own copy:',
  copyAction: 'Copy',
  moveAction: 'Move',
  cancel: 'Cancel',
  copied: (name: string, where: string) => `Copied ${name} to ${where}`,
  moved: (name: string, where: string) => `Moved ${name} to ${where}`,
  copyFailed: 'Could not copy it',
  moveFailed: 'Could not move it',
  undoCopyNote: 'Undo moves the copy to the trash.',
  deleteTitle: (name: string) => `Delete ${name}?`,
  deleteBody: (path: string, days: number) =>
    `${path} goes to Vitrine’s skills trash, where it can be restored for ${plural(days, 'day', 'days')}.`,
  deleteLink: (target: string) => `It is a link: only the link goes, and ${target} stays.`,
  deleteUncommitted: (repo: string) => `Shows in ${repo} as an uncommitted change.`,
  deleteAction: 'Delete',
  deleted: (name: string) => `${name} is in the trash`,
  deleteFailed: 'Could not delete it',
  refused: 'Not possible here',

  // The trash.
  trash: 'Trash',
  trashCount: (n: number) => (n > 0 ? `Trash, ${n}` : 'Trash'),
  trashTitle: 'Skills trash',
  trashEmpty: 'Nothing deleted.',
  trashNote: (days: number, folder: string) =>
    `Deleted skills stay ${plural(days, 'day', 'days')} in ${folder}, then go for good.`,
  trashFrom: 'Was in',
  trashLink: (target: string) => `A link to ${target}`,
  trashDeleted: (when: string) => `deleted ${when}`,
  trashGoes: (days: number) =>
    days > 0
      ? `goes for good in ${plural(days, 'day', 'days')}`
      : 'goes for good at the next sweep',
  restore: 'Restore',
  restoreNamed: (name: string) => `Restore ${name}`,
  restored: (name: string) => `${name} is back`,
  restoreFailed: 'Could not restore it',
  emptyOne: 'Delete for good…',
  emptyNamed: (name: string) => `Delete ${name} for good`,
  emptyTitle: (name: string) => `Delete ${name} for good?`,
  emptyBody: 'It leaves the trash and cannot be restored.',
  emptyAction: 'Delete for good',
  emptied: (name: string) => `${name} is gone for good`,
  emptyFailed: 'Could not delete it',
  open: 'Open',
} as const;

/** Why an action is refused, in words. */
export const REFUSAL: Record<SkillRefusal, string> = {
  vitrine: 'Vitrine installs this skill, and its next deploy would put it back.',
  plugin: 'A plugin’s skill goes with its plugin: copy it out instead.',
  managed: 'Your organisation’s managed settings put this skill here.',
  synced: 'claude.ai keeps this skill in step with your account.',
  command: 'An older command file: move it by hand.',
  broken: 'The link leads nowhere: there is nothing to copy.',
  outside: 'It is not inside a skills folder Vitrine knows.',
  sameSource: 'It is already there.',
  exists: 'The destination already holds a folder of that name.',
  sameName: 'The destination already has a skill of that name.',
  unknownDestination: 'Not one of the places a skill can go.',
  gone: 'The place it came from is no longer a skills folder Vitrine knows.',
};

/** A frontmatter value in words: lists joined, flags as yes or no, maps as their keys. */
export function fieldText(value: SkillFieldValue): string {
  if (value === null) return SKILLS.fieldEmpty;
  if (typeof value === 'boolean') return value ? SKILLS.fieldYes : SKILLS.fieldNo;
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') return value || SKILLS.fieldEmpty;
  if (Array.isArray(value)) return value.map(fieldText).join(', ') || SKILLS.fieldEmpty;
  return JSON.stringify(value, null, 2);
}

/** Readable names for the documented frontmatter fields. */
export const FIELD_LABEL: Record<string, string> = {
  name: 'Name',
  description: SKILLS.description,
  when_to_use: SKILLS.whenToUse,
  'argument-hint': 'Argument hint',
  arguments: 'Arguments',
  'disable-model-invocation': 'Claude may not start it',
  'user-invocable': 'In the / menu',
  'allowed-tools': 'Tools allowed without asking',
  'disallowed-tools': 'Tools taken away',
  model: 'Model',
  effort: 'Effort',
  context: 'Context',
  agent: 'Subagent',
  background: 'In the background',
  hooks: 'Hooks',
  paths: 'Files that start it',
  shell: 'Shell',
  metadata: 'Metadata',
  license: 'Licence',
  compatibility: 'Compatibility',
};

/** How many skills come from one kind of source, as the summary says it. */
export function kindCount(kind: SkillSourceKind, skills: number, sources: number): string {
  if (kind === 'project')
    return `${skills.toLocaleString('en')} in ${plural(sources, 'project', 'projects')}`;
  if (kind === 'plugin')
    return `${skills.toLocaleString('en')} in ${plural(sources, 'plugin', 'plugins')}`;
  if (kind === 'synced') return `${skills.toLocaleString('en')} from claude.ai`;
  return `${skills.toLocaleString('en')} ${kind}`;
}

/** Each kind of hint, as a short name. */
export const HINT_KIND: Record<SkillProblemKind, string> = {
  noDescription: 'No description',
  badFrontmatter: 'Fields that do not parse',
  nameMismatch: 'Name differs from its folder',
  duplicate: 'Same name in two places',
  longDescription: 'Description past the limit',
  missingFile: 'Points to a missing file',
  brokenLink: 'Link that leads nowhere',
  unused: 'Not used in 30 days',
};

/** The hints, in words. */
export const HINT = {
  noDescription:
    'No description. Claude picks a skill by its description; without one it reads the first line of the instructions.',
  badFrontmatter: (message: string | null) =>
    `The fields at the top do not parse, so Claude Code loads the instructions without them${message ? `: ${message}` : '.'}`,
  nameMismatch: (name: string, folder: string) =>
    `Named ${name}, in a folder named ${folder}: the name is what / and Claude use.`,
  duplicateWins: (others: string) =>
    `${others} has the same name; this one runs, by Claude Code’s order (managed, then personal, then project; a skill before a command).`,
  duplicateLoses: (others: string) =>
    `${others} has the same name and runs instead of this one, by Claude Code’s order (managed, then personal, then project; a skill before a command).`,
  duplicateUnknown: (others: string) =>
    `${others} has the same name; Claude Code’s documentation does not say which one runs.`,
  longDescription: (chars: number, limit: number) =>
    `The description and when_to_use run to ${chars.toLocaleString('en')} characters; Claude Code cuts them at ${limit.toLocaleString('en')} in its listing.`,
  missingFile: (path: string) => `The instructions point to ${path}, which is not in the folder.`,
  brokenLink: (target: string) =>
    `The folder is a link to ${target}, which does not exist: Claude Code cannot load it.`,
  unused: (when: string | null) =>
    when
      ? `Not used in the last 30 days (last ${when}).`
      : 'Never used in the sessions Vitrine has read.',
} as const;

// ------------------------------------------------------------------ plugins

/** Where a catalogue says a plugin is fetched from, in words. */
export function originText(origin: PluginOrigin): string {
  switch (origin.kind) {
    case 'path':
      return `Kept in the marketplace itself${origin.path ? `, ${origin.path}` : ''}`;
    case 'github':
      return `GitHub repository ${origin.repo ?? ''}`.trim();
    case 'url':
      return `Git repository ${origin.url ?? ''}`.trim();
    case 'git-subdir':
      return `${origin.path ?? 'A folder'} in ${origin.url ?? 'a git repository'}`;
    case 'npm':
      return `npm package ${origin.package ?? ''}`.trim();
    case 'archive':
      return `Zip archive ${origin.url ?? ''}`.trim();
    case 'command':
      return 'A command the marketplace names, run on this machine at install';
    default:
      return 'A source this page does not read';
  }
}

/** Where an install is, in words. */
export function scopeText(scope: string, project: string | null): string {
  const name = project ?? 'a project';
  if (scope === 'user') return 'Every project';
  if (scope === 'project') return `${name}, for everyone in the repository`;
  if (scope === 'local') return `${name}, only for you`;
  if (scope === 'managed') return 'Set up by your organisation';
  return scope;
}

export const PLUGINS = {
  page: 'Plugins',
  views: 'Skills and plugins',
  skillsTab: SKILLS_PAGE,
  pluginsTab: 'Plugins',
  tabUpdates: (n: number) => `, ${plural(n, 'update', 'updates')} available`,
  list: 'Plugins offered',
  pane: (name: string) => `Plugin ${name}`,
  overview: 'All marketplaces at a glance',

  // The summary over the list.
  summary: 'Plugins on this machine',
  counts: (plugins: number, markets: number) =>
    `${plural(plugins, 'plugin', 'plugins')} in ${plural(markets, 'marketplace', 'marketplaces')}`,
  installed: (n: number) => `${n.toLocaleString('en')} installed`,
  updates: (n: number) => plural(n, 'update', 'updates'),
  updatesShow: 'Show the plugins with an update',
  updatesAll: 'Show every plugin',
  upToDate: 'Up to date',

  // The list's controls.
  filterLabel: 'Filter the plugins',
  filterPlaceholder: 'Name, description or author',
  states: 'State',
  state: {
    update: 'With an update',
    on: 'Installed and on',
    off: 'Installed and off',
    available: 'Not installed',
  },
  marketplaces: 'Marketplaces',
  noMatch: 'No plugin matches these filters.',

  // A marketplace's heading.
  refresh: (name: string) => `Refresh ${name}`,
  refreshWord: 'Refresh',
  refreshHint: 'Fetch its catalogue again with claude plugin marketplace update',
  refreshing: (name: string) => `Refreshing ${name}…`,
  refreshed: (name: string) => `${name} refreshed`,
  refreshFailed: (name: string) => `Could not refresh ${name}`,
  problem: {
    missing: 'Its catalogue is not on this machine.',
    unreadable: 'Its catalogue could not be read.',
    invalid: 'Its catalogue lists no plugins.',
  },
  unknown: 'Not among the marketplaces Claude Code knows any more; its installs remain.',

  // A row.
  onMark: 'Installed',
  offMark: 'Off',
  updateMark: 'Update',
  unlisted: 'No longer in the catalogue',

  // Nothing at all.
  noneTitle: 'No marketplaces yet',
  noneBody:
    'Claude Code knows no plugin marketplace on this machine. Add one in a terminal with claude plugin marketplace add, then come back to browse it here.',
  pickOne: 'Choose a plugin to see what it brings into your sessions before you install it.',
  goneTitle: 'This plugin is not offered here any more',
  goneBody: 'Its marketplace no longer lists it, and it is not installed.',
  back: 'Back to the plugins',

  // The overview of marketplaces.
  marketplaceFrom: (source: string | null, from: string | null) =>
    [source, from].filter(Boolean).join(' ') || 'Source not recorded',
  marketplaceCounts: (plugins: number, installed: number) =>
    `${plural(plugins, 'plugin', 'plugins')}, ${installed.toLocaleString('en')} installed`,
  refreshedAt: (when: string) => `fetched ${when}`,
  autoUpdate: 'Updates itself in the background',

  // One plugin.
  by: (author: string) => `by ${author}`,
  marketplace: 'Marketplace',
  origin: 'Fetched from',
  originRef: (ref: string) => `at ${ref}`,
  originSha: (sha: string) => `commit ${sha.slice(0, 12)}`,
  version: 'Version',
  versionNone: 'The catalogue names none',
  category: 'Category',
  links: 'Links',
  homepage: 'Homepage',
  repository: 'Repository',
  installs: 'Installed',
  notInstalled: 'Not installed.',
  installOn: 'On',
  installOff: 'Off',
  updateTo: (version: string | null) =>
    version ? `Version ${version} is available` : 'The catalogue points at a newer commit',
  runs: 'Runs code in every session',
  runsNote:
    'Hooks run their command whenever the event happens; servers and monitors start with each session. They run as you, with your files, your keys and your network.',
  runsNone: 'No hooks, servers, monitors or executables.',
  hooks: 'Hooks',
  hookOn: (event: string, matcher: string | null) => (matcher ? `${event}, ${matcher}` : event),
  mcpServers: 'MCP servers',
  lspServers: 'Language servers',
  monitors: 'Background monitors',
  executables: 'Executables on the Bash tool’s PATH',
  given: (names: string[]) => `Given ${names.join(', ')}`,
  brings: 'What it brings',
  skills: 'Skills',
  agents: 'Agents',
  noSkills: 'No skills or commands.',
  openSkill: (name: string) => `Open ${name} on the Skills page`,
  context: 'In every session’s context',
  listing: (chars: number) =>
    chars > 0
      ? `${plural(chars, 'character', 'characters')} of skill descriptions, about ${plural(Math.round(chars / 4), 'token', 'tokens')}, while it is on`
      : 'No skill descriptions',
  readFrom: {
    catalogue: 'Read from the marketplace’s copy.',
    install: 'Read from the installed copy.',
  },
  unknownContents:
    'The catalogue only says where to fetch it from. What it brings, hooks and servers included, is known once Claude Code has fetched it at install.',
  problems: 'Not read',
  readme: 'Read me',
  readmeShow: 'Show the read me',
  readmeHide: 'Hide the read me',
  when: 'Running sessions keep what they loaded: /reload-plugins in a session applies the change, and new sessions load it.',
  noCommand:
    'Claude Code’s command was not found on this server’s PATH, so plugins are not installed from here.',

  // Install, update, uninstall.
  install: 'Install…',
  update: 'Update…',
  uninstall: 'Uninstall…',
  actionsFor: (name: string) => `Actions for ${name}`,
  installTitle: (name: string) => `Install ${name}?`,
  installAbout: 'Claude Code fetches it and turns it on where you choose.',
  where: 'Where',
  scope: {
    user: 'Every project (user)',
    project: 'One project, shared with the repository (project)',
    local: 'One project, only for you (local)',
  },
  scopeNote: {
    user: 'Turned on in your user settings.',
    project:
      'Turned on in the project’s .claude/settings.json, which is committed: everyone who clones the repository is asked to install it.',
    local: 'Turned on in the project’s .claude/settings.local.json.',
  },
  project: 'Project',
  alreadyThere: 'It is already installed there.',
  runsCommand: 'Runs',
  installAction: 'Install',
  updateAction: 'Update',
  uninstallAction: 'Uninstall',
  updateTitle: (name: string) => `Update ${name}?`,
  updateAbout: (from: string | null, to: string | null, where: string) =>
    `${where}: from ${from ?? 'its version'} to ${to ?? 'the catalogue’s latest'}.`,
  updateNew: 'What the new version brings',
  uninstallTitle: (name: string) => `Uninstall ${name}?`,
  uninstallAbout: (where: string) =>
    `Claude Code removes it from ${where}: its skills, hooks and servers stop loading there. Its saved data is deleted when this is its last install.`,
  running: 'Running…',
  output: 'What Claude Code said',
  shownCommand:
    'Its marketplace runs a command on this machine to fetch it, and only a terminal can accept that:',
  installedName: (name: string) => `Installed ${name}`,
  updated: (name: string) => `Updated ${name}`,
  uninstalled: (name: string) => `Uninstalled ${name}`,
  installFailed: 'Could not install it',
  updateFailed: 'Could not update it',
  uninstallFailed: 'Could not uninstall it',
} as const;
