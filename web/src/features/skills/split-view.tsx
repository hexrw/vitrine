// What the Skills page's two views share: the tabs that switch between the skills and the plugins,
// and the list beside the open item. As on the Sessions page, the list and the item sit side by
// side on a wide screen (the split is the owner's to drag, the same width for both views) and one
// at a time on a phone.
import { Link } from '@tanstack/react-router';
import { type ReactNode, useState, useSyncExternalStore } from 'react';
import { usePanelRef } from 'react-resizable-panels';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import { readStored, writeStored } from '@/hooks/use-stored';
import { PLUGINS, SKILLS } from '@/lib/glossary-skills';
import { cn } from '@/lib/utils';

/** Where the list and the item sit side by side (Tailwind's md). */
const WIDE = '(min-width: 48rem)';

export function useWide(): boolean {
  return useSyncExternalStore(
    (change) => {
      const query = window.matchMedia(WIDE);
      query.addEventListener('change', change);
      return () => query.removeEventListener('change', change);
    },
    () => window.matchMedia(WIDE).matches,
  );
}

/** The list's width the owner dragged it to, in px (this browser). */
const LIST_WIDTH_KEY = 'vitrine.skills.listWidth';
const LIST_MIN = 280;
const listDefault = () => Math.round(Math.min(440, Math.max(300, window.innerWidth / 4)));

function storedListWidth(): number | null {
  const n = Number(readStored(LIST_WIDTH_KEY));
  return Number.isFinite(n) && n >= LIST_MIN && n <= 4000 ? Math.round(n) : null;
}

/** The list and the pane beside it on a wide screen; on a phone, both, each hiding itself. */
export function SplitView({ nav, pane }: { nav: ReactNode; pane: ReactNode }) {
  const wide = useWide();
  const listPanel = usePanelRef();
  const [listWidth] = useState(() => storedListWidth() ?? listDefault());
  if (!wide) {
    return (
      <>
        {nav}
        {pane}
      </>
    );
  }
  return (
    <ResizablePanelGroup
      orientation="horizontal"
      className="min-h-0"
      onLayoutChanged={(_, meta) => {
        const px = listPanel.current?.getSize().inPixels;
        if (meta.isUserInteraction && px) writeStored(LIST_WIDTH_KEY, String(Math.round(px)));
      }}
    >
      <ResizablePanel
        id="list"
        panelRef={listPanel}
        defaultSize={`${listWidth}px`}
        minSize={`${LIST_MIN}px`}
        maxSize="50%"
        groupResizeBehavior="preserve-pixel-size"
      >
        {nav}
      </ResizablePanel>
      <ResizableHandle
        aria-label={SKILLS.resizeList}
        title={SKILLS.resizeListHint}
        disableDoubleClick
        onDoubleClick={() => {
          writeStored(LIST_WIDTH_KEY, '');
          listPanel.current?.resize(`${listDefault()}px`);
        }}
        className="w-3 bg-transparent before:absolute before:top-1/2 before:left-1/2 before:h-10 before:w-1 before:-translate-x-1/2 before:-translate-y-1/2 before:rounded-full before:bg-foreground/20 before:opacity-0 before:transition-[opacity,background-color] after:w-3 focus-visible:ring-0 focus-visible:ring-offset-0 data-[separator=active]:before:bg-primary data-[separator=active]:before:opacity-100 data-[separator=focus]:before:bg-ring data-[separator=focus]:before:opacity-100 data-[separator=hover]:before:opacity-100"
      />
      <ResizablePanel id="skill" minSize="360px" className="flex h-full min-h-0">
        {pane}
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}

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
    cn(TAB, on ? 'font-semibold text-foreground' : 'text-muted-foreground hover:text-foreground');
  const skills = (
    <Link
      to="/skills/{-$id}"
      params={{ id: undefined }}
      aria-current={current === 'skills' ? 'page' : undefined}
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
