// Mermaid is large: it loads on first use, in chunks of its own.

const loadModule = () => import('mermaid');
type MermaidApi = Awaited<ReturnType<typeof loadModule>>['default'];

let loading: Promise<MermaidApi> | null = null;
let queue: Promise<unknown> = Promise.resolve();
let counter = 0;

function load(): Promise<MermaidApi> {
  if (!loading) {
    loading = loadModule().then((module) => module.default);
    loading.catch(() => {
      loading = null; // try again next time
    });
  }
  return loading;
}

const token = (name: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/** Draws one diagram as SVG markup, in the page's light or dark palette. */
export function renderDiagram(source: string, dark: boolean): Promise<string> {
  // Mermaid's settings are global: draw one diagram at a time.
  const run = queue.then(async () => {
    const mermaid = await load();
    const font = getComputedStyle(document.body).fontFamily;
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: dark ? 'dark' : 'neutral',
      fontFamily: font,
      themeVariables: {
        fontFamily: font,
        // Edge labels sit on the case colour, not on the theme's grey slab.
        edgeLabelBackground: token('--card'),
        background: token('--card'),
      },
    });
    const id = `vitrine-diagram-${++counter}`;
    try {
      const { svg } = await mermaid.render(id, source);
      return svg;
    } finally {
      // A failed render leaves its scratch element behind.
      document.getElementById(id)?.remove();
      document.getElementById(`d${id}`)?.remove();
    }
  });
  queue = run.catch(() => undefined);
  return run;
}

/** The first line of whatever Mermaid threw. */
export function reasonOf(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return (
    text
      .split('\n')
      .find((line) => line.trim() !== '')
      ?.trim() ?? 'unknown error'
  );
}
