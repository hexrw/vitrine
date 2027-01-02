// The map for a screen reader, and where the keyboard's focus lives: a heading for each region and
// a link for each session, in the order one reads the map, out of sight. The drawing beside it is
// hidden from a reader and shows a ring where the focus is here, so both have one order. One Tab
// stop: the arrow keys go to the nearest session that way (map-page.tsx).
import { type MouseEvent, memo, type ReactNode, useId } from 'react';
import { ago } from '@/lib/format';
import { MAP } from '@/lib/glossary-map';
import { LIFECYCLE, LONG } from '@/lib/glossary-terminal';
import { type MapNode, relationsInWords, type Scene } from '@/lib/map/scene';
import type { Said } from './use-said';

interface LinkProps {
  node: MapNode;
  says: string;
  stop: boolean;
  onEnter: (node: MapNode) => void;
  onFocus: (key: string) => void;
}

const hrefOf = (n: MapNode): string | undefined =>
  n.session ? `/sessions/${n.session.id}` : (n.linked?.href ?? undefined);

const NodeLink = memo(
  function NodeLink({ node, says, stop, onEnter, onFocus }: LinkProps): ReactNode {
    return (
      <li>
        <a
          href={hrefOf(node) ?? '#'}
          data-map-node={node.key}
          tabIndex={stop ? 0 : -1}
          onFocus={() => onFocus(node.key)}
          onClick={(event: MouseEvent) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey) return;
            event.preventDefault();
            onEnter(node);
          }}
        >
          {says}
        </a>
      </li>
    );
  },
  (a, b) =>
    a.says === b.says &&
    a.stop === b.stop &&
    a.node.key === b.node.key &&
    hrefOf(a.node) === hrefOf(b.node) &&
    a.onEnter === b.onEnter &&
    a.onFocus === b.onFocus,
);

/** Every session's sentence is written again when one of them changed, never as the map moves. */
export const MapList = memo(function MapList({
  scene,
  focus,
  picked,
  said,
  now,
  onEnter,
  onFocus,
}: {
  scene: Scene;
  focus: string | null;
  /** Those chosen for one message to all of them. */
  picked: ReadonlySet<string>;
  said: (node: MapNode) => Said | null;
  now: number;
  onEnter: (node: MapNode) => void;
  onFocus: (key: string) => void;
}): ReactNode {
  const help = useId();
  const stop = focus && scene.node.has(focus) ? focus : scene.nodes[0]?.key;
  return (
    <nav aria-label={MAP.listName} aria-describedby={help} className="sr-only" data-map-list="">
      <p id={help}>{MAP.listHelp}</p>
      {scene.regions.map((r) => (
        <section key={r.key}>
          <h2>
            {[
              MAP.heading(r.kind, r.name, r.count, r.waits),
              r.paused ? MAP.paused : null,
              r.lastSeenAt !== null ? MAP.lastSeen(ago(r.lastSeenAt, now)) : null,
            ]
              .filter(Boolean)
              .join(', ')}
          </h2>
          <ul>
            {scene.nodes
              .filter((n) => n.region === r.key)
              .map((n) => (
                <NodeLink
                  key={n.key}
                  node={n}
                  stop={n.key === stop}
                  onEnter={onEnter}
                  onFocus={onFocus}
                  says={[
                    n.title,
                    picked.has(n.key) ? LIFECYCLE.chosen : null,
                    n.lead ? MAP.lead : null,
                    n.long ? LONG.name : null,
                    n.word,
                    said(n)?.text,
                    ...relationsInWords(scene, n.key),
                  ]
                    .filter(Boolean)
                    .join(', ')}
                />
              ))}
          </ul>
        </section>
      ))}
    </nav>
  );
});
