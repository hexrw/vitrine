// The first page. What it says is what README.md and the guide say; each claim links to the page that
// explains it, and a page that is not in the guide fails the build. The one shape on it is the slanted
// cut of Vitrine's own mark: the tab of the cases, of the buttons and of the pictures' frames.
import type { GuideIndex } from '../src/core/guide.ts';
import { escapeHtml as e, pageUrl, SOURCE } from './lib.ts';

interface Given {
  index: GuideIndex;
  /** A picture's file name in site/pictures and its address on the site. */
  pictures: ReadonlyMap<string, string>;
  version: string;
  problems: string[];
}

const INSTALL = 'git clone https://github.com/hexrw/vitrine\ncd vitrine\n./install.sh';

/** A session of the stack: its colour, what it asks, and the card that answers it. */
interface Case {
  title: string;
  state: string;
  colour: string;
  mine: string;
  told: string;
  card: string;
}

const answer = (words: string, kind = '') =>
  `<button type="button" class="act ${kind}" data-answer>${e(words)}</button>`;

/** The words of the cards are the app's own (web/src/lib/glossary-chat.ts). */
const CASES: Case[] = [
  {
    title: 'Cart total with a coupon',
    state: 'Waits 11 min',
    colour: 'blue',
    mine: 'The total is wrong when a coupon is used. Find out why and fix it.',
    told: 'The cart takes the coupon off twice: once on each line, and once more at the end.',
    card: `<fieldset><legend>Should the coupon come off before tax or after it?</legend>
<label class="choice"><input type="radio" name="tax" checked><span><b>Before tax</b> As the receipts do it now.</span></label>
<label class="choice"><input type="radio" name="tax"><span><b>After tax</b> The customer pays a little more.</span></label></fieldset>
<p class="does">${answer('Send answers', 'main')}</p>`,
  },
  {
    title: 'Add a gift message',
    state: 'Waits 8 min',
    colour: 'pink',
    mine: 'Let a customer write a short message for a gift, at checkout.',
    told: 'The field is in place, with 200 characters at most. The database needs a column for it.',
    card: `<p class="asks">Run a command?</p>
<pre><code>bun run migrate --name gift-message</code></pre>
<p>Add the column for the gift message</p>
<p class="does">${answer('Allow once', 'main')}${answer('Deny')}</p>`,
  },
  {
    title: 'Shorter addresses',
    state: 'Waits 2 min',
    colour: 'teal',
    mine: 'Product addresses carry an id nobody can read. Use the name.',
    told: 'I have read how the shop makes its links, and have a plan before I change any.',
    card: `<p class="asks">Claude has a plan for you to approve</p>
<ul><li>Every product opens at its name</li><li>The old addresses lead to the new ones</li><li>Links in e-mails change last</li></ul>
<p class="does">${answer('Approve', 'main')}${answer('Keep planning…')}</p>`,
  },
  {
    title: 'Delivery days',
    state: 'Working',
    colour: 'gold',
    mine: 'Show the delivery day on the order page, for the address chosen.',
    told: 'The page shows the day. I am checking what it says on a holiday.',
    card: `<p class="asks">Nothing waits on you.</p>
<p>5 sessions are working. In Vitrine a small panel does the same: one at a time, the longest wait first.</p>
<p class="does"><button type="button" class="act" data-again>Ask me again</button></p>`,
  },
  {
    title: 'The slow product list',
    state: 'Working',
    colour: 'green',
    mine: 'The product list takes four seconds. Find out why.',
    told: 'One query runs for each product. I am joining the prices into the first one.',
    card: '',
  },
];

export function landing({ index, pictures, version, problems }: Given): string {
  const guide = (id: string, words?: string, kind = '') => {
    const page = index.byId.get(id);
    if (!page) problems.push(`the first page links to ${id}, which the guide does not have`);
    return `<a${kind && ` class="${kind}"`} href="${pageUrl(id)}">${e((words ?? page?.title ?? id).replaceAll("'", '’'))}</a>`;
  };
  const picture = (name: string) => {
    const src = pictures.get(name);
    if (!src) problems.push(`the first page shows ${name}, which is not in site/pictures`);
    return src ?? '';
  };
  /**
   * A screenshot in both themes, and as the app looks in a narrower window, whose words stay readable
   * beside the text, and on a phone. The styles show the theme that fits, and only what is shown is
   * fetched.
   */
  const shot = (name: string, alt: string) =>
    (['light', 'dark'] as const)
      .map(
        (theme) =>
          `<picture class="on-${theme}"><source media="(max-width: 40rem)" srcset="${picture(`${name}-hand-${theme}.webp`)}" width="390" height="600"><source media="(max-width: 110rem)" srcset="${picture(`${name}-mid-${theme}.webp`)}" width="1024" height="720"><img src="${picture(`${name}-${theme}.webp`)}" width="1440" height="900" alt="${e(alt)}" loading="lazy" decoding="async"></picture>`,
      )
      .join('');
  /** A picture in its case: the tab says what it shows. */
  const framed = (tab: string, inside: string, kind = '') =>
    `<figure class="frame ${kind}"><figcaption class="tab">${e(tab)}</figcaption>${inside}</figure>`;

  const stack = CASES.map(
    (one, at) => `<article class="case ${one.colour}" style="--at:${at}" data-case${at > 0 ? ' inert' : ''}>
<h3 class="tab" tabindex="-1"><span>${e(one.title)}</span><i data-state data-asks="${e(one.state)}">${e(one.state)}</i></h3>
<div class="open"><div class="told"><p class="mine">${e(one.mine)}</p><p>${e(one.told)}</p></div>
${one.card && `<div class="card" data-ui>${one.card}</div>`}</div>
</article>`,
  ).join('\n');

  const pages = [
    {
      tab: 'Sessions',
      shot: 'sessions',
      alt: 'The Sessions page: the list of sessions at the left, the chat of the chosen one beside it with a question to answer',
      title: 'Every session in one list',
      say: 'The ones that ask stand first, then those at work. Each runs in its own terminal, which keeps going when you close the browser.',
      links: guide('sessions/the-sessions-page') + guide('terminal/the-terminal-view'),
    },
    {
      tab: 'New session',
      shot: 'start',
      alt: 'The New session dialog, with a first prompt, the project and where the session runs',
      title: 'Start one from a sentence',
      say: 'Write the first prompt and pick the project. It can run in a worktree of its own, or begin from a GitHub or Jira ticket.',
      links: guide('sessions/start-a-session') + guide('projects/tickets-and-connections'),
    },
    {
      tab: 'To do',
      shot: 'todo',
      alt: 'To do: the questions and permission prompts that wait, with the chosen one open beside the list',
      title: 'What they need from you',
      say: 'Questions, permission prompts, plans to approve and the things only you can do, answered here without opening a session.',
      links: guide('todo/to-do-and-questions') + guide('todo/answer-one-by-one'),
    },
    {
      tab: 'Usage',
      shot: 'usage',
      alt: 'Usage: what the sessions cost at list price, by day and by project',
      title: 'What they used',
      say: 'Tokens and cost at list price for each session and its subagents. One that uses far more than usual is flagged while it works.',
      links: guide('usage/usage-and-cost') + guide('usage/plan-limits'),
    },
  ];

  return `<main id="main" tabindex="-1">
<section class="hero">
<div class="say">
<h1>Your Claude Code sessions, on&nbsp;view</h1>
<div>
<p class="lead">Vitrine is a page on your own computer. It runs your sessions, shows what each one did, and brings you their questions.</p>
<p class="acts"><a class="button" href="#install">Install Vitrine</a>${guide('start/start-here', 'Read the guide')}</p>
</div>
</div>
<h2 class="hidden">Sessions that wait on you</h2>
<p class="waits"><span data-waits aria-live="polite">Three of these wait on you. Answer the one in front.</span><span>Early, version ${e(version)}. For macOS and Linux.</span></p>
<div class="stack" data-stack>
${stack}
</div>
</section>

<section class="gist">
<h2 class="hidden">What Vitrine does</h2>
<p>Close the browser and a session goes on <span class="chip busy" data-ui>Working</span>. What it made stands on its own page, with how it was checked <span class="chip ran" data-ui>Ran</span>. What it asks <span class="chip waits-on" data-ui>Waits on you</span> in one list, at your desk or on your phone.</p>
</section>

<section class="pages">
<h2>One page for all of them</h2>
<div class="views">
${pages
  .map(
    (one, i) => `<input type="radio" name="view" id="view-${one.shot}" class="hidden"${i === 0 ? ' checked' : ''}>
<label for="view-${one.shot}">${e(one.tab)}</label>`,
  )
  .join('\n')}
${pages
  .map(
    (one) => `<div class="view" data-view="${one.shot}">
<figure>${shot(one.shot, one.alt)}</figure>
<div class="about"><h3>${e(one.title)}</h3><p>${e(one.say)}</p><p class="links">${one.links}</p></div>
</div>`,
  )
  .join('\n')}
</div>
</section>

<section class="checks">
<div class="head"><h2>Every “done” says how it knows</h2>
<p>A session keeps a card: its goal, what must be true at the end, what it decided and why. Each check on it carries one of these words.</p></div>
<dl>
<div><dt>Ran</dt><dd>A test or a command ran, and its result is on the page.</dd></div>
<div><dt>Seen</dt><dd>It looked at the screen, and left the picture or the video.</dd></div>
<div><dt>Read only</dt><dd>It reasoned from the code. Nothing ran.</dd></div>
<div><dt>Not checked</dt><dd>It says so, and says why.</dd></div>
</dl>
<div class="proof">
${framed('A session’s Overview', shot('overview', 'The Overview of a session: its goal, what was verified and how, its pull request, and the video it recorded'))}
<div><p>You read the result, with the screenshots, videos, diagrams and changed files that prove it, in place of a long report in a terminal.</p>
<p class="links">${guide('sessions/a-sessions-views')}${guide('search-and-data/day-by-day')}${guide('search-and-data/search')}</p></div>
</div>
</section>

<section class="alone">
<div class="held"><h2>Left alone, within limits</h2>
<p>Sessions can work while you do something else. How far they go is yours to set, and a session cannot change it.</p></div>
<div class="rows">
<div class="row" style="--at:0"><h3 class="tab">Permission stays with you</h3><div><p>Every prompt asks you, until you choose which kinds Vitrine may allow after a short wait. Force pushes, recursive deletes and anything that touches credentials always wait for you.</p>${guide('chat/accept-prompts-by-itself')}</div></div>
<div class="row" style="--at:1"><h3 class="tab">A session can wake itself</h3><div><p>It asks to be woken at a time, with a note to itself, and goes on in the same conversation. You set how often, how far ahead and what a day of it may spend.</p>${guide('scheduling/wake-ups')}</div></div>
<div class="row" style="--at:2"><h3 class="tab">Routines start on their own</h3><div><p>A morning brief, the open pull requests, a dependency check: a saved prompt or a command, at its times.</p>${guide('scheduling/routines')}</div></div>
<div class="row" style="--at:3"><h3 class="tab">Heavy commands take turns</h3><div><p>Dev servers, test runs, builds and installs run a few at a time across all sessions, so the computer does not run out of memory.</p>${guide('slot/the-heavy-slot')}</div></div>
<div class="row" style="--at:4"><h3 class="tab">Long talks end with a handoff</h3><div><p>When its context fills up, a session finishes the task, writes down what it was doing and what is next, and compacts itself.</p>${guide('sessions/compaction-and-handoffs')}</div></div>
</div>
</section>

<section class="hand">
<div class="lead-in"><h2>Answer from your phone</h2>
<p>Pair it over your own Tailscale network, then read, answer and start sessions from it, wherever you are.</p>
<p class="links">${guide('remote/pair-a-device')}${guide('remote/vitrine-on-a-phone')}</p></div>
<figure class="phone">${(['light', 'dark'] as const)
    .map(
      (theme) =>
        `<video class="on-${theme}" width="390" height="844" poster="${picture(`phone-${theme}.webp`)}" data-clip="${picture(`phone-${theme}.mp4`)}" muted loop playsinline preload="none" aria-label="On a phone, a session asks a question; an answer is chosen and sent"></video>`,
    )
    .join('')}<button type="button" class="play" data-play hidden>Pause</button></figure>
<div class="notes">
<div><h3>Off until you turn it on</h3><p>A phone you lose is cut off at once. The vault, pairing and what loosens a check stay on the computer itself.</p>${guide('remote/what-a-paired-device-can-do')}</div>
<div><h3>More than one computer</h3><p>Link a server and a laptop that each run Vitrine, and see in one place what the sessions of both are doing.</p>${guide('remote/link-two-computers')}</div>
<div><h3>Two apps, both early</h3><p>A desktop app puts what waits on you in the menu bar. An iPhone app is a window onto the same page. You build both yourself.</p>${guide('start/the-desktop-app')}${guide('iphone/the-iphone-app')}</div>
</div>
</section>

<section class="stands">
<figure><img src="${picture('vitrine.webp')}" width="1574" height="888" alt="A room of glass display cases on wooden tables, with posters on the wall, in an old black and white photograph" loading="lazy" decoding="async"><figcaption>A vitrine is a glass case that things are shown in.</figcaption></figure>
<div><h2>Where it stands</h2>
<div class="facts"><p>Vitrine is early: version ${e(version)}, and it changes often. It was built for one person’s Mac first, and macOS still gets most of the use.</p>
<p>Linux works, also as a server without a screen; its desktop parts are the least tested. Windows is not supported.</p>
<p>It is for one person. There are no accounts and no teams, and what it keeps stays in a folder on your computer.</p>
<p class="links"><a href="${SOURCE}" rel="noopener">The source on GitHub</a><a href="/changelog/">What changed in each version</a></p></div></div>
</section>

<section class="install" id="install">
<div class="first"><h2>Install it with three lines</h2>
<p>You need a Mac or a Linux machine that you alone use, git, Bun 1.3 or newer, and Claude Code 2.1.326 or newer, logged in.</p>
<div class="code"><pre tabindex="0"><code>${e(INSTALL)}</code></pre><button type="button" class="copy" data-copy>Copy</button></div>
<p>It builds in its own folder, shows you everything it will write outside it, and asks before it does. Then <code>vitrine open</code> opens the page.</p>
<p class="links">${guide('start/install-update-remove', 'The install step by step')}</p></div>
<div class="know"><h3>Know this first</h3>
<dl>
<div><dt>It writes into Claude Code’s own files</dt><dd>Instructions, skills, hooks, allow rules and a tool, besides a command and two background services. <code>vitrine uninstall</code> takes them out again.</dd></div>
<div><dt>It uses a little of your Claude plan</dt><dd>A small model reads the first prompts of each new session, and once a month Claude Code audits your instructions. You can turn both off.</dd></div>
<div><dt>The page has no password</dt><dd>It holds what your sessions did, with any secret their screens showed. Install it only on a computer that you alone use.</dd></div>
</dl></div>
</section>

<section class="asked">
<h2>Questions</h2>
<div>
<div>
<details name="asked" open><summary>Does it replace Claude Code?</summary><p>No. It runs the Claude Code you already have, in a terminal you can open and type in. A session you start elsewhere shows its page here too, and you can continue it in Vitrine once it has ended.</p></details>
<details name="asked"><summary>Where does my data go?</summary><p>Into a folder on your computer. There is no account to make and no server of Vitrine’s own. It asks GitHub, GitLab or Jira for the pull requests and tickets your sessions name, with your own login, and fetches icon sets from a public host, which you can turn off.</p></details>
<details name="asked"><summary>What does it cost?</summary><p>Vitrine is free for non-commercial use. Your sessions use your own Claude plan or API key, as they do without it.</p></details>
</div>
<div>
<details name="asked"><summary>Can it answer prompts without me?</summary><p>Only the kinds you choose, and only after you switch that on. Questions and plans always wait for you, and so do the prompts that could do real damage.</p></details>
<details name="asked"><summary>Can I run it on a server?</summary><p>Yes, on Linux, without a screen. Reach it from your laptop or phone over your Tailscale network, or link it with the Vitrine on your laptop.</p></details>
<details name="asked"><summary>How do I take it off again?</summary><p><code>vitrine uninstall</code> lists what goes and what stays, and asks. Your data and Vitrine’s folder stay until you delete them.</p></details>
</div>
</div>
</section>
</main>`;
}
