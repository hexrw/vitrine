// Composio's apps in Settings (docs/composio.md, "Apps"), as rules and words: whether the list
// shows, a row's lines, its actions (one list for its menu, its buttons and the palette's entry),
// the poll while a sign-in is pending, the scope a dialog sends, Connect's request and the
// provider's own page of connected apps. No DOM: tested in composio-apps.test.ts, menus.test.ts
// and modes.test.ts.
import type {
  ComposioApp,
  ComposioAppState,
  ComposioConnectRequest,
  ComposioScopeRequest,
  ComposioToolkit,
} from '@shared/types';
import { COMPOSIO, COMPOSIO_APPS } from './glossary-composio';
import type { SettingsSearch } from './route-search';
import type { MenuEntry } from './row-menu';

/** The palette's Connect an app: Settings searched to Composio, its dialog opened. */
export const COMPOSIO_CONNECT_PALETTE = {
  id: 'composio-connect',
  label: COMPOSIO_APPS.connect,
  words: COMPOSIO_APPS.connectWords,
  search: { q: COMPOSIO.title, open: 'composio-connect' },
} as const satisfies {
  id: string;
  label: string;
  words: string;
  search: SettingsSearch & { q: string };
};

/** How often the page asks while a sign-in is pending (the server's own rule: 5 s for 2 min). */
export const POLL_EVERY_MS = 5_000;
/** Past a pending sign-in's end, how long the page still asks for the server's verdict. */
const VERDICT_SLACK_MS = 30_000;

/** Whether the apps show: Composio on, a key kept, and its last test not failed. */
export const appsShown = (
  kind: 'off' | 'none' | 'kept',
  kept: { problem?: string | null } | null,
): boolean => kind === 'kept' && kept !== null && !kept.problem;

/** Vitrine's own row: its actions apply. Another user's account, or one made elsewhere, is shown. */
export const manageable = (app: Pick<ComposioApp, 'id' | 'own'>): boolean =>
  app.id !== null && app.own;

export type Tone = 'ok' | 'wait' | 'bad';

const TONES: Record<ComposioAppState, Tone> = {
  pending: 'wait',
  active: 'ok',
  failed: 'bad',
  expired: 'bad',
  inactive: 'bad',
  gone: 'bad',
  removing: 'bad',
};

/** Where the app may be used, in words. */
export function scopeText(app: Pick<ComposioApp, 'id' | 'scope' | 'projectNames'>): string {
  if (app.id === null) return COMPOSIO_APPS.noProjects;
  if (app.scope === 'all') return COMPOSIO_APPS.allProjects;
  return app.projectNames.length > 0
    ? COMPOSIO_APPS.someProjects(app.projectNames)
    : COMPOSIO_APPS.noProjects;
}

/** A row's lines: the app and its alias, the account as Composio names it, state, scope, mode. */
export function appRow(app: ComposioApp): {
  title: string;
  label: string | null;
  state: string;
  tone: Tone;
  about: string;
  scope: string;
  mode: string;
} {
  const about =
    app.problem ??
    (app.id === null
      ? app.own
        ? COMPOSIO_APPS.outside
        : COMPOSIO_APPS.otherUser
      : COMPOSIO_APPS.stateAbout[app.state]);
  return {
    title: app.alias ? `${app.name} · ${app.alias}` : app.name,
    label: app.label,
    state: COMPOSIO_APPS.states[app.state],
    tone: TONES[app.state],
    about,
    scope: scopeText(app),
    mode: COMPOSIO_APPS.modes[app.mode],
  };
}

export type ComposioAppAction = 'reconnect' | 'scope' | 'mode' | 'remove';

/** An action's name, the same in the row's menu, its buttons and the palette. */
export function actionLabel(action: ComposioAppAction, app: Pick<ComposioApp, 'state'>): string {
  if (action === 'remove' && app.state === 'removing') return COMPOSIO_APPS.removeAgain;
  return COMPOSIO_APPS.actions[action];
}

/**
 * A row's menu, the one definition its menu and buttons use: Reconnect (not while a removal is
 * unfinished, saying why), Scope, Mode, then Remove (Remove again after a failed one). Nothing for
 * an account Vitrine has no row for.
 */
export function composioAppMenu(
  app: Pick<ComposioApp, 'id' | 'own' | 'state'>,
): MenuEntry<ComposioAppAction>[] {
  if (!manageable(app)) return [];
  const removing = app.state === 'removing';
  const entry = (
    id: ComposioAppAction,
    group: MenuEntry['group'],
    disabled: string | null = null,
  ): MenuEntry<ComposioAppAction> => ({ id, label: actionLabel(id, app), group, disabled });
  return [
    entry('reconnect', 'state', removing ? COMPOSIO_APPS.reconnectWhileRemoving : null),
    entry('scope', 'organise'),
    entry('mode', 'organise'),
    entry('remove', 'danger'),
  ];
}

/** The buttons a row shows: Reconnect unless connected, Scope, Mode and Remove; Remove again alone. */
export function appButtons(app: Pick<ComposioApp, 'id' | 'own' | 'state'>): ComposioAppAction[] {
  if (!manageable(app)) return [];
  if (app.state === 'removing') return ['remove'];
  const shown = composioAppMenu(app).map((e) => e.id);
  return app.state === 'active' ? shown.filter((a) => a !== 'reconnect') : shown;
}

/** How long a sign-in is waited for (the server's rule). */
export const LINK_WAIT_MS = 2 * 60_000;

/**
 * While a sign-in is pending the page asks again (`wait`); connected, it says so; anything else,
 * or a pending one the server has not ruled on well past its end, stops (`stopped`). With no
 * answer yet, it waits from `startedAt` as long as the server would.
 */
export function pollStep(
  app: Pick<ComposioApp, 'state' | 'linkExpiresAt'> | null | undefined,
  now: number,
  startedAt: number,
): 'wait' | 'connected' | 'stopped' {
  if (!app) return now < startedAt + LINK_WAIT_MS + VERDICT_SLACK_MS ? 'wait' : 'stopped';
  if (app.state === 'active') return 'connected';
  if (app.state !== 'pending') return 'stopped';
  return app.linkExpiresAt === null || now < app.linkExpiresAt + VERDICT_SLACK_MS
    ? 'wait'
    : 'stopped';
}

/** Scope's request: all projects, or the projects ticked (none ticked: nothing to send). */
export function scopeRequest(all: boolean, ids: readonly string[]): ComposioScopeRequest | null {
  if (all) return { scope: 'all' };
  const unique = [...new Set(ids)];
  return unique.length > 0 ? { scope: 'projects', projectIds: unique } : null;
}

/** Connect's request for a toolkit of the catalogue; null for one Vitrine keeps as its own. */
export function connectRequest(
  toolkit: Pick<ComposioToolkit, 'slug' | 'name' | 'refused'>,
  alias: string,
): ComposioConnectRequest | null {
  if (toolkit.refused) return null;
  const a = alias.trim().slice(0, 64);
  return { toolkit: toolkit.slug, name: toolkit.name, alias: a || null };
}

/**
 * The provider's own page of apps that hold access, which Remove's confirmation links: Composio
 * warns that deleting alone does not always revoke there. Google's and Microsoft's; null for others.
 */
export function providerPage(toolkit: string): { provider: string; url: string } | null {
  const slug = toolkit.toLowerCase();
  if (slug === 'gmail' || slug.startsWith('google')) {
    return { provider: 'Google', url: 'https://myaccount.google.com/connections' };
  }
  if (slug === 'outlook' || slug.startsWith('microsoft') || slug.startsWith('one_drive')) {
    return { provider: 'Microsoft', url: 'https://account.live.com/consent/Manage' };
  }
  return null;
}
