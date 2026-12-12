// Colours code off the page's thread (components/code-colours.ts asks): shiki with its JavaScript
// regex engine and the theme of lib/code.ts, whose colours are CSS variables, so one colouring
// serves both themes. Each grammar is a chunk of its own, loaded the first time a block in it is
// seen. What goes back is text and a kind per run, never markup.
import { createHighlighterCore, type HighlighterCore, type ThemeRegistration } from 'shiki/core';
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript';
import { COLOUR_LIMIT, type CodeLanguage, type Run, runsOf, THEME } from '@/lib/code';

type Grammar = () => Promise<{ default: unknown }>;

/** Written out one by one so the bundler makes each a chunk of its own. */
const GRAMMARS: Record<CodeLanguage, Grammar> = {
  shellscript: () => import('shiki/langs/shellscript.mjs'),
  shellsession: () => import('shiki/langs/shellsession.mjs'),
  typescript: () => import('shiki/langs/typescript.mjs'),
  tsx: () => import('shiki/langs/tsx.mjs'),
  javascript: () => import('shiki/langs/javascript.mjs'),
  jsx: () => import('shiki/langs/jsx.mjs'),
  json: () => import('shiki/langs/json.mjs'),
  jsonc: () => import('shiki/langs/jsonc.mjs'),
  css: () => import('shiki/langs/css.mjs'),
  scss: () => import('shiki/langs/scss.mjs'),
  html: () => import('shiki/langs/html.mjs'),
  xml: () => import('shiki/langs/xml.mjs'),
  yaml: () => import('shiki/langs/yaml.mjs'),
  toml: () => import('shiki/langs/toml.mjs'),
  markdown: () => import('shiki/langs/markdown.mjs'),
  python: () => import('shiki/langs/python.mjs'),
  go: () => import('shiki/langs/go.mjs'),
  rust: () => import('shiki/langs/rust.mjs'),
  sql: () => import('shiki/langs/sql.mjs'),
  diff: () => import('shiki/langs/diff.mjs'),
  docker: () => import('shiki/langs/docker.mjs'),
  ini: () => import('shiki/langs/ini.mjs'),
  dotenv: () => import('shiki/langs/dotenv.mjs'),
  make: () => import('shiki/langs/make.mjs'),
  swift: () => import('shiki/langs/swift.mjs'),
  kotlin: () => import('shiki/langs/kotlin.mjs'),
  java: () => import('shiki/langs/java.mjs'),
  c: () => import('shiki/langs/c.mjs'),
  cpp: () => import('shiki/langs/cpp.mjs'),
  csharp: () => import('shiki/langs/csharp.mjs'),
  ruby: () => import('shiki/langs/ruby.mjs'),
  php: () => import('shiki/langs/php.mjs'),
  lua: () => import('shiki/langs/lua.mjs'),
  graphql: () => import('shiki/langs/graphql.mjs'),
  vue: () => import('shiki/langs/vue.mjs'),
  svelte: () => import('shiki/langs/svelte.mjs'),
};

export interface ColourRequest {
  id: number;
  code: string;
  lang: CodeLanguage;
}

export interface ColourAnswer {
  id: number;
  /** Each line's runs; null when the block stays plain (no grammar, a failure). */
  lines: Run[][] | null;
}

let core: Promise<HighlighterCore> | null = null;
const grammars = new Map<CodeLanguage, Promise<boolean>>();

const highlighter = () => {
  core ??= createHighlighterCore({
    themes: [THEME as unknown as ThemeRegistration],
    langs: [],
    engine: createJavaScriptRegexEngine(),
  });
  return core;
};

/** The grammar loaded into the highlighter; false when it cannot be. */
function grammar(lang: CodeLanguage): Promise<boolean> {
  let loading = grammars.get(lang);
  if (!loading) {
    const load = Object.hasOwn(GRAMMARS, lang) ? GRAMMARS[lang] : null;
    loading = load
      ? Promise.all([highlighter(), load()]).then(
          async ([h, module]) => {
            await h.loadLanguage(module.default as Parameters<HighlighterCore['loadLanguage']>[0]);
            return true;
          },
          () => false,
        )
      : Promise.resolve(false);
    grammars.set(lang, loading);
  }
  return loading;
}

async function colour({ id, code, lang }: ColourRequest): Promise<ColourAnswer> {
  try {
    if (!(await grammar(lang))) return { id, lines: null };
    const tokens = (await highlighter()).codeToTokensBase(code, {
      lang,
      theme: THEME.name,
      // A line longer than this stays plain: minified text takes the grammars long.
      tokenizeMaxLineLength: COLOUR_LIMIT.lineChars,
      tokenizeTimeLimit: 500,
    });
    return { id, lines: tokens.map((line) => runsOf(line)) };
  } catch {
    return { id, lines: null };
  }
}

interface WorkerScope {
  onmessage: ((event: MessageEvent<ColourRequest>) => void) | null;
  postMessage: (answer: ColourAnswer) => void;
}
const scope = self as unknown as WorkerScope;

scope.onmessage = (event) => {
  void colour(event.data).then((answer) => scope.postMessage(answer));
};
