// Which file of the build takes a module that several pages share (docs/web.md, "Lazy chunks and the
// first-load budget"). One file for all of them made every page fetch what any page needs. A piece
// here is what certain pages reach, and a module goes into the first piece that wants it. So a piece
// is complete with the ones before it: what a module imports is reached wherever the module is, and
// no piece needs a later one. Used by vite.config.ts; the sizes are checked by page-weight.ts.

/** What the bundler knows of its modules: who imports whom, null for one not in the build. */
export interface ModuleGraph {
  getModuleInfo: (
    id: string,
  ) => { importedIds: readonly string[]; importers: readonly string[] } | null;
}

/** The Sessions list in the column: on every page, right after the first paint. */
export const COLUMN = 'features/terminal/sessions-host.tsx';

/** What else the shell fetches right after the first paint, on every page. */
export const AFTER_PAINT = [
  'components/ui/sonner.tsx',
  'components/ui/tooltip.tsx',
  'features/errors/surfaces.tsx',
  'features/inbox/inbox-badge.tsx',
  'features/shortcuts/shortcut-engine.ts',
  'features/spring/spring-host.tsx',
  'features/storage/load-mark.tsx',
  'features/terminal/slot-indicator.tsx',
  'features/todo/todo-badge.tsx',
  'features/usage/limits-badge.tsx',
] as const;

export interface Piece {
  /** The file's name in the build: `<name>-<hash>.js`. */
  name: string;
  /** Files of web/src: what one of them reaches, or with `all` what every one of them does. */
  of: readonly string[];
  all?: boolean;
  /** Takes any module, a page's own included, where the others take what is shareable. */
  any?: boolean;
}

/** In this order: a module goes into the first that wants it. */
export const PIECES: readonly Piece[] = [
  { name: 'shared', of: [COLUMN, ...AFTER_PAINT] },
  // The rest of the column, which every page draws: some forty small files otherwise.
  { name: 'column', of: [COLUMN], any: true },
  { name: 'shared-work', of: ['features/terminal/home-pane.tsx', 'routes/todo-route.tsx'] },
  {
    name: 'shared-talk',
    of: ['routes/session-route.tsx', 'features/chat/chat-view.tsx'],
    all: true,
  },
  { name: 'shared-session', of: ['routes/session-route.tsx'] },
  { name: 'shared-chat', of: ['features/chat/chat-view.tsx'] },
];

/** What at least three pages share and none of the pieces above wants. */
export const REST = 'shared-more';

/**
 * What a piece may take: the icons, the parts of Radix and our own shared folders, and with each
 * of them what it imports.
 */
export const SHAREABLE =
  /[\\/](node_modules[\\/](lucide-react|@radix-ui|radix-ui|@floating-ui)|web[\\/]src[\\/](components|lib|api|hooks))[\\/]/;

const ICON = /[\\/]node_modules[\\/]lucide-react[\\/]/;

/**
 * Half a kilobyte that the tooltip, which every page fetches, has in common with Select alone: in
 * Select's piece it brought all of that piece to every page.
 */
const OF_THE_TOOLTIP = /[\\/]node_modules[\\/]@radix-ui[\\/]react-visually-hidden[\\/]/;

/**
 * Packages that name all their parts in one file. Walking through it would say that whoever takes
 * one icon takes all of them; the build leaves out what nobody names.
 */
const INDEX = /[\\/]node_modules[\\/](?:lucide-react|radix-ui)[\\/]/;

/** Everything `from` reaches by plain imports, itself included. */
export function reachedFrom(from: string, graph: ModuleGraph): Set<string> {
  const reached = new Set([from]);
  for (const id of reached) {
    if (INDEX.test(id)) continue;
    const info = graph.getModuleInfo(id);
    if (!info && id === from) {
      throw new Error(`web/bundle/pieces.ts names ${from}, which is not in the build`);
    }
    for (const next of info?.importedIds ?? []) reached.add(next);
  }
  return reached;
}

/** Whether a module is shareable or comes along with one that is: something shareable imports it. */
function takenAlong(id: string, graph: ModuleGraph, known: Map<string, boolean>): boolean {
  const seen = new Set([id]);
  let taken = false;
  for (const up of seen) {
    taken = SHAREABLE.test(up) || known.get(up) === true;
    if (taken) break;
    if (known.has(up)) continue;
    for (const importer of graph.getModuleInfo(up)?.importers ?? []) seen.add(importer);
  }
  known.set(id, taken);
  return taken;
}

/**
 * The piece a shared module goes into, null for one that no piece wants or may take. The walk is
 * made once, at the first module asked about: by then the build knows every import.
 */
export function pieceFinder(
  src: string,
  pieces: readonly Piece[] = PIECES,
): (id: string, graph: ModuleGraph) => string | null {
  let wants: { name: string; any: boolean; has: (id: string) => boolean }[] | null = null;
  const along = new Map<string, boolean>();
  return (id, graph) => {
    wants ??= pieces.map(({ name, of, all, any = false }) => {
      const reached = of.map((file) => reachedFrom(`${src}/${file}`, graph));
      return {
        name,
        any,
        has: (module) =>
          all ? reached.every((r) => r.has(module)) : reached.some((r) => r.has(module)),
      };
    });
    // An icon is a few lines, and the column alone draws most of them: all in the first piece.
    if (ICON.test(id) || OF_THE_TOOLTIP.test(id)) return pieces[0]?.name ?? null;
    const shareable = takenAlong(id, graph, along);
    return wants.find((piece) => (piece.any || shareable) && piece.has(id))?.name ?? null;
  };
}
