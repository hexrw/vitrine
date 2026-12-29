// The tabs in the bar of the Skills page's two views, which switch between the skills and the
// plugins.
import { Link } from '@tanstack/react-router';
import { PLUGINS } from '@/lib/glossary-skills';
import { cn } from '@/lib/utils';

const TAB =
  'inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-sm no-underline outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:h-11 pointer-coarse:px-4';

/** Skills or plugins: two links in the bar; the open one is the page's name, its h1. */
export function SkillsTabs({
  current,
  updates,
}: {
  current: 'skills' | 'plugins';
  /** Plugins with an update; shown on the Plugins tab when more than none. */
  updates?: number;
}) {
  const tab = (on: boolean) =>
    cn(
      TAB,
      // On a phone the open one is the page's name, large, as every list page's.
      on
        ? 'font-semibold text-foreground phone:pl-1'
        : 'text-muted-foreground hover:text-foreground',
    );
  const skills = (
    <Link
      to="/skills/{-$id}"
      params={{ id: undefined }}
      aria-current={current === 'skills' ? 'page' : undefined}
      data-large-name={current === 'skills' ? '' : undefined}
      className={tab(current === 'skills')}
    >
      {PLUGINS.skillsTab}
    </Link>
  );
  const plugins = (
    <Link
      to="/skills/plugins/{-$plugin}"
      params={{ plugin: undefined }}
      aria-current={current === 'plugins' ? 'page' : undefined}
      data-large-name={current === 'plugins' ? '' : undefined}
      aria-label={updates ? `${PLUGINS.pluginsTab}${PLUGINS.tabUpdates(updates)}` : undefined}
      className={tab(current === 'plugins')}
    >
      {PLUGINS.pluginsTab}
      {updates !== undefined && updates > 0 && (
        <span aria-hidden="true" className="fact">
          {updates}
        </span>
      )}
    </Link>
  );
  return (
    <nav aria-label={PLUGINS.views} className="-ml-1 flex min-w-0 items-center">
      {current === 'skills' ? <h1 tabIndex={-1}>{skills}</h1> : skills}
      {current === 'plugins' ? <h1 tabIndex={-1}>{plugins}</h1> : plugins}
    </nav>
  );
}
