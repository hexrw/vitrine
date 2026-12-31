// The docs site's one script: the theme's switch, Copy on code, the menu on a phone, the search, and
// what the first page lets a reader do. Every page reads without it.
//
// The search is the app's own (searchGuide in src/core/guide.ts) over an index fetched when the
// search is first opened, so a word finds the same page here and in Vitrine's Guide.
import { type GuideIndex, type GuidePage, headingsOf, searchGuide } from '../src/core/guide.ts';
import { anchorsOf, pageUrl, waitingWords } from './lib.ts';

const root = document.documentElement;
const all = <T extends HTMLElement>(selector: string) => [
  ...document.querySelectorAll<T>(selector),
];
const one = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector);

// ------------------------------------------------------------------ the theme

const dark = matchMedia('(prefers-color-scheme: dark)');
const isDark = () => (root.dataset.theme ? root.dataset.theme === 'dark' : dark.matches);

for (const button of all('[data-theme-switch]')) {
  button.hidden = false;
  button.addEventListener('click', () => {
    const next = isDark() ? 'light' : 'dark';
    // The system's own choice needs no memory: it is followed again when it changes.
    const system = dark.matches ? 'dark' : 'light';
    if (next === system) delete root.dataset.theme;
    else root.dataset.theme = next;
    try {
      if (next === system) localStorage.removeItem('theme');
      else localStorage.setItem('theme', next);
    } catch {}
  });
}

// ------------------------------------------------------------------ copy

for (const button of all('[data-copy]')) {
  button.addEventListener('click', async () => {
    const code = button.parentElement?.querySelector('pre')?.innerText.trimEnd() ?? '';
    try {
      await navigator.clipboard.writeText(code);
      button.textContent = 'Copied';
    } catch {
      button.textContent = 'Press ⌘C';
      const pre = button.parentElement?.querySelector('pre');
      if (pre) getSelection()?.selectAllChildren(pre);
    }
    setTimeout(() => {
      button.textContent = 'Copy';
    }, 1600);
  });
}

// ------------------------------------------------------------------ the guide's menu on a phone

const side = one('#side');
const menu = one('[data-menu]');
if (side && menu) {
  const narrow = matchMedia('(max-width: 60rem)');
  menu.setAttribute('role', 'button');
  menu.setAttribute('aria-expanded', 'false');
  menu.addEventListener('click', (event) => {
    if (!narrow.matches) return;
    event.preventDefault();
    const open = side.classList.toggle('shown');
    menu.setAttribute('aria-expanded', String(open));
  });
  const here = side.querySelector<HTMLElement>('[aria-current]');
  if (here && here.offsetTop > side.clientHeight - 80) {
    side.scrollTop = here.offsetTop - side.clientHeight / 2;
  }
}

// The part being read, marked in "On this page".
const marks = new Map(
  all<HTMLAnchorElement>('.docs > .contents a').map((a) => [decodeURI(a.hash.slice(1)), a]),
);
if (marks.size > 0) {
  const heads = [...marks.keys()].map((id) => document.getElementById(id)).filter((h) => h !== null);
  const mark = () => {
    const read = heads.filter((h) => h.getBoundingClientRect().top < 140).at(-1) ?? heads[0];
    for (const [id, a] of marks) a.toggleAttribute('data-here', id === read?.id);
  };
  addEventListener('scroll', () => requestAnimationFrame(mark), { passive: true });
  mark();
}

// ------------------------------------------------------------------ search

type Kept = Omit<GuidePage, 'headings' | 'since'>;

let loading: Promise<GuideIndex> | null = null;
const words = new Map<string, number>();

function index(): Promise<GuideIndex> {
  loading ??= fetch('/search.json')
    .then((r) => (r.ok ? (r.json() as Promise<Kept[]>) : Promise.reject(new Error(`${r.status}`))))
    .then((kept) => {
      const pages = kept.map((p) => ({ ...p, since: null, headings: headingsOf(p.body) }));
      for (const p of pages) {
        for (const w of `${p.title} ${p.keywords.join(' ')} ${p.body}`.toLowerCase().split(/[^a-z0-9]+/)) {
          if (w.length > 2) words.set(w, (words.get(w) ?? 0) + 1);
        }
      }
      return { dir: '', pages, byId: new Map(pages.map((p) => [p.id, p])), problems: [] };
    });
  loading.catch(() => {
    loading = null;
  });
  return loading;
}

/** The query with its last, half-typed word completed to the guide's commonest one. */
function completed(query: string): string {
  const last = /[a-z0-9]+$/i.exec(query)?.[0].toLowerCase();
  if (!last || last.length < 2 || words.has(last)) return query;
  let best = '';
  for (const [w, n] of words) {
    if (w.startsWith(last) && n > (words.get(best) ?? 0)) best = w;
  }
  return best ? query.slice(0, -last.length) + best : query;
}

const dialog = one<HTMLDialogElement>('dialog.search');
const input = dialog?.querySelector('input');
const list = dialog?.querySelector<HTMLElement>('#hits');
const none = dialog?.querySelector<HTMLElement>('.none');

if (dialog && input && list && none) {
  let chosen = 0;

  const options = () => [...list.querySelectorAll<HTMLElement>('[role=option]')];
  const choose = (to: number) => {
    const rows = options();
    chosen = rows.length > 0 ? (to + rows.length) % rows.length : 0;
    rows.forEach((row, i) => {
      row.setAttribute('aria-selected', String(i === chosen));
      if (i === chosen) row.scrollIntoView({ block: 'nearest' });
    });
    if (rows[chosen]) input.setAttribute('aria-activedescendant', rows[chosen].id);
    else input.removeAttribute('aria-activedescendant');
  };

  const show = async () => {
    const query = input.value.trim();
    let guide: GuideIndex;
    try {
      guide = await index();
    } catch {
      none.textContent = 'The search could not load. The guide’s first page lists every page.';
      return;
    }
    if (query !== input.value.trim()) return;
    const hits = query ? searchGuide(guide, completed(query)) : [];
    list.replaceChildren(
      ...hits.map((hit, i) => {
        const page = guide.byId.get(hit.id);
        const row = document.createElement('li');
        row.id = `hit-${i}`;
        row.setAttribute('role', 'option');
        const link = document.createElement('a');
        const heads = page?.headings.map((h) => h.text) ?? [];
        const part = hit.heading ? anchorsOf(heads)[heads.indexOf(hit.heading)] : undefined;
        link.href = (hit.id === 'changelog' ? '/changelog/' : pageUrl(hit.id)) + (part ? `#${part}` : '');
        link.tabIndex = -1;
        const title = document.createElement('strong');
        title.textContent = hit.title;
        const where = document.createElement('span');
        const heading = hit.heading?.replace(/[*`]/g, '');
        where.textContent = [page?.section, heading].filter(Boolean).join(': ');
        const about = document.createElement('p');
        about.textContent = hit.summary;
        link.append(title, where, about);
        link.addEventListener('click', () => dialog.close());
        row.append(link);
        row.addEventListener('pointermove', () => i !== chosen && choose(i));
        return row;
      }),
    );
    input.setAttribute('aria-expanded', String(hits.length > 0));
    none.textContent =
      query && hits.length === 0
        ? `Nothing in the guide matches "${query}".`
        : query
          ? ''
          : 'Type a word: a page, a button, what you want to do.';
    choose(0);
  };

  const open = () => {
    if (dialog.open) return;
    dialog.showModal();
    input.select();
    void show();
  };

  for (const button of all('[data-search]')) {
    button.hidden = false;
    button.addEventListener('click', open);
    button.addEventListener('pointerenter', () => void index().catch(() => {}), { once: true });
  }
  addEventListener('keydown', (event) => {
    const typing = (event.target as HTMLElement | null)?.closest('input, textarea, select');
    const slash = event.key === '/' && !typing && !event.metaKey && !event.ctrlKey && !event.altKey;
    const k = event.key === 'k' && (event.metaKey || event.ctrlKey);
    if (!slash && !k) return;
    event.preventDefault();
    open();
  });
  input.addEventListener('input', () => void show());
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') choose(chosen + 1);
    else if (event.key === 'ArrowUp') choose(chosen - 1);
    else if (event.key === 'Enter') options()[chosen]?.querySelector('a')?.click();
    else return;
    event.preventDefault();
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
}

// ------------------------------------------------------------------ the first page: the stack

const still = matchMedia('(prefers-reduced-motion: reduce)');
const stack = one('[data-stack]');
const waits = one('[data-waits]');
if (stack && waits) {
  const start = [...stack.querySelectorAll<HTMLElement>('[data-case]')];
  let cases = [...start];
  let busy = false;
  const place = () => {
    cases.forEach((c, at) => {
      c.style.setProperty('--at', String(at));
      c.inert = at > 0;
    });
    const left = cases.filter((c) => c.querySelector('[data-answer]') && c.dataset.done === undefined);
    waits.textContent = waitingWords(left.length);
  };
  const front = () => cases[0]?.querySelector<HTMLElement>('.tab')?.focus({ preventScroll: true });
  /** The front case was answered: its session works again, behind the others. */
  const answered = () => {
    const gone = cases[0];
    if (!gone || busy) return;
    busy = true;
    gone.dataset.done = '';
    gone.dataset.leaves = '';
    if (cases[1]) cases[1].inert = false;
    const land = () => {
      const state = gone.querySelector('[data-state]');
      if (state) state.textContent = 'Working';
      delete gone.dataset.leaves;
      cases = [...cases.slice(1), gone];
      gone.dataset.back = '';
      place();
      front();
      gone.getBoundingClientRect();
      delete gone.dataset.back;
      busy = false;
    };
    if (still.matches) land();
    else setTimeout(land, 340);
  };
  for (const button of stack.querySelectorAll('[data-answer]')) button.addEventListener('click', answered);
  stack.querySelector('[data-again]')?.addEventListener('click', () => {
    cases = [...start];
    for (const c of cases) {
      delete c.dataset.done;
      const state = c.querySelector<HTMLElement>('[data-state]');
      if (state) state.textContent = state.dataset.asks ?? '';
    }
    place();
    front();
  });
}

// ------------------------------------------------------------------ the first page: what moves

// The clip plays while it is on the screen, and never for a reader who asked for less motion.
const clips = all<HTMLVideoElement>('[data-clip]');
const play = one('[data-play]');
if (clips.length > 0 && play) {
  let stopped = still.matches;
  let seen = false;
  const say = () => {
    play.textContent = stopped ? 'Play the clip' : 'Pause the clip';
  };
  const turn = () => {
    for (const clip of clips) {
      if (!seen || stopped || clip.offsetParent === null) {
        clip.pause();
        continue;
      }
      if (!clip.src) clip.src = clip.dataset.clip ?? '';
      clip.play().catch(() => {});
    }
  };
  play.hidden = false;
  say();
  play.addEventListener('click', () => {
    stopped = !stopped;
    say();
    turn();
  });
  const figure = play.parentElement;
  if (figure) {
    new IntersectionObserver(([entry]) => {
      seen = entry?.isIntersecting ?? false;
      turn();
    }).observe(figure);
  }
  // The other theme has a clip of its own.
  new MutationObserver(turn).observe(root, { attributeFilter: ['data-theme'] });
  dark.addEventListener('change', turn);
}

// The parts of a section rise as it is reached. Only what is still below the screen is hidden, and
// only here, so a page without this script shows everything.
if (document.body.classList.contains('home') && !still.matches) {
  const parts = all('.gist p, .pages > h2, .views label, .head > *, .checks dt, .checks dd, .proof > *, .held, .rows > div, .lead-in, .phone, .notes > div, .stands figure, .stands h2, .facts, .first, .know, .asked h2, details[name]');
  const reached = new IntersectionObserver(
    (entries) => {
      for (const { isIntersecting, target } of entries) {
        if (!isIntersecting) continue;
        (target as HTMLElement).dataset.rise = 'in';
        reached.unobserve(target);
      }
    },
    { rootMargin: '0px 0px 4% 0px' },
  );
  for (const part of parts) {
    if (part.getBoundingClientRect().top < innerHeight) continue;
    const beside = parts.filter((p) => p.parentElement === part.parentElement);
    part.style.setProperty('--n', String(Math.min(beside.indexOf(part), 3)));
    part.dataset.rise = 'below';
    reached.observe(part);
  }
}
