// The first page. What it says is what README.md and the guide say; each claim links to the page that
// explains it, and a page that is not in the guide fails the build.
import type { GuideIndex } from '../src/core/guide.ts';
import { escapeHtml as e, LICENSE_NAME, LICENSE_URL, pageUrl, SOURCE } from './lib.ts';

interface Given {
  index: GuideIndex;
  /** A picture's file name in site/pictures and its address on the site. */
  pictures: ReadonlyMap<string, string>;
  version: string;
  problems: string[];
}

const INSTALL = 'git clone https://github.com/hexrw/vitrine && cd vitrine\n./install.sh';

export function landing({ index, pictures, version, problems }: Given): string {
  const guide = (id: string, words?: string) => {
    const page = index.byId.get(id);
    if (!page) problems.push(`the first page links to ${id}, which the guide does not have`);
    return `<a href="${pageUrl(id)}">${e(words ?? page?.title ?? id)}</a>`;
  };
  /** A screenshot in both themes; the styles show the one that fits, and only that one is fetched. */
  const shot = (name: string, alt: string, width: number, height: number, kind = '') => {
    const one = (theme: 'light' | 'dark') => {
      const src = pictures.get(`${name}-${theme}.webp`);
      return src
        ? `<img class="on-${theme}" src="${src}" width="${width}" height="${height}" alt="${e(alt)}" loading="lazy" decoding="async">`
        : '';
    };
    const both = one('light') + one('dark');
    return both ? `<figure class="shot ${kind}">${both}</figure>` : '';
  };

  return `<main id="main" tabindex="-1">
<section class="hero">
<h1>See what your Claude Code sessions did</h1>
<div class="say">
<div><p class="lead">Vitrine is an app on your own Mac or Linux machine. It runs your sessions, shows what each one made, and brings you their questions.</p>
<p class="acts"><a class="button" href="#install">Install Vitrine</a><a class="quiet" href="${pageUrl('start/start-here')}">Read the first ten minutes</a></p></div>
<p class="facts">Early: version ${e(version)}, for macOS and Linux.${LICENSE_NAME ? ' Source available, free for non-commercial use.' : ''}</p>
</div>
<div class="stage">
<div class="session" data-ui data-session="asks" aria-label="A session that waits for an answer: try it" role="group">
<p class="top"><span class="tile" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4h2l2.4 11h10.2L20 7H6.2"/><circle cx="9" cy="19.5" r="1.3"/><circle cx="16.5" cy="19.5" r="1.3"/></svg></span><strong>Cart total with a coupon</strong><span class="state" aria-live="polite"><i class="asks">Waits on you</i><i class="works edits">Working</i><i class="done">Done</i></span></p>
<p class="mine">The total is wrong when a coupon is used. Find out why and fix it.</p>
<p>The cart takes the coupon off twice: once per line and once at the end. I can fix it either way.</p>
<div class="ask">
<p><strong>Should the coupon come off before tax or after it?</strong></p>
<button type="button" data-answer="before" data-words="Before tax.">Before tax<span>As the receipts do it now</span></button>
<button type="button" data-answer="after" data-words="After tax.">After tax<span>The customer pays a little less</span></button>
</div>
<p class="mine said" data-said></p>
<ul class="calls"><li>Edit <code>src/cart/total.ts</code></li><li>Run <code>bun test cart</code>: 14 pass</li></ul>
<div class="end"><p>Fixed. The coupon comes off once, and the total and the receipt agree.</p><button type="button" data-again>Ask me again</button></div>
</div>
<p class="note">This is how a session asks. Choose an answer.</p>
</div>
</section>

${shot('sessions', 'The Sessions page: the list of sessions on the left, the chat of the chosen one on the right', 1440, 900, 'wide')}

<section class="proofs">
<h2>The work, where you can see it</h2>
<div>
<div><h3>Sessions outlive the window</h3><p>Each one runs in its own terminal, which keeps going when you close the browser. Open the page again and it is where you left it.</p></div>
<div><h3>You look at the result</h3><p>Screenshots, videos, diagrams and changed files stand on the session’s page, beside the conversation that made them.</p></div>
<div><h3>Questions find you</h3><p>What a session needs from you waits in one list. Answer there, and the session goes on.</p></div>
</div>
</section>

<section class="does">
<h2>What it does</h2>
<div class="row"><div><h3>Answer from anywhere</h3>
<p>Questions, permission prompts, plans to approve and things only you can do come together in To do. Take them one by one, the longest wait first, without opening a session.</p>
<p>${guide('todo/to-do-and-questions')} ${guide('todo/answer-one-by-one')} ${guide('chat/answer-permission-prompts')}</p></div>
${shot('todo', 'To do: the questions, prompts and action items that wait on you, with the chosen one beside the list', 1000, 540)}</div>
<div class="pair"><div><h3>See every session</h3>
<p>One list holds the sessions that wait, work and rest, grouped by project. Search finds any of them by a word somebody wrote, a ticket or a folder, and Day by day shows prompts, commits and pull requests in order.</p>
<p>${guide('sessions/the-sessions-page')} ${guide('search-and-data/search')} ${guide('search-and-data/day-by-day')}</p></div>
<div><h3>Let sessions work alone safely</h3>
<p>Choose which permission prompts are allowed by themselves; some never are. Sessions can wake later to carry on, routines start on a schedule, and heavy commands take turns so the computer keeps up.</p>
<p>${guide('chat/accept-prompts-by-itself')} ${guide('scheduling/wake-ups')} ${guide('scheduling/routines')} ${guide('slot/the-heavy-slot')}</p></div></div>
<div class="row turned">${shot('usage', 'Usage: what the sessions used and cost, by day and by session', 1000, 640)}
<div><h3>Keep costs down</h3>
<p>See what each session and its subagents used, priced at list price, and how much of your plan’s limits is left. A session that uses far more than usual is flagged. Long conversations compact at a good moment, with a handoff.</p>
<p>${guide('usage/usage-and-cost')} ${guide('usage/plan-limits')} ${guide('sessions/compaction-and-handoffs')}</p></div></div>
<div class="row phone"><div class="stack"><div><h3>Use it on your phone</h3>
<p>Pair a phone over your own Tailscale network, then read and answer your sessions from it. Remote access is off until you turn it on, and a lost phone is cut off at once.</p>
<p>${guide('remote/pair-a-device')} ${guide('remote/vitrine-on-a-phone')} ${guide('remote/revoke-a-device')}</p></div>
<div><h3>Work on more than one computer</h3>
<p>Link a server and a laptop that each run Vitrine, and see in one place what the sessions of both are doing.</p>
<p>${guide('remote/link-two-computers')} ${guide('remote/what-follows-you')}</p></div></div>
<div class="stage">${shot('phone', 'A session’s chat on a phone, with a question to answer', 390, 844, 'tall')}</div></div>
</section>

<section class="install" id="install">
<h2>Install it on your computer</h2>
<div class="two">
<div>
<p>You need a Mac or a Linux machine that you alone use, git, Bun 1.3 or newer, and Claude Code 2.1.326 or newer, logged in.</p>
<div class="code"><pre tabindex="0"><code>${INSTALL}</code></pre><button type="button" class="copy" data-copy>Copy</button></div>
<p>The install builds inside its folder, prints a list of everything it will write outside it, and asks before it writes any of that. Then <code>vitrine open</code> opens the page.</p>
<p>${guide('start/install-update-remove', 'The install step by step, updating, and taking it off again')}</p>
</div>
<div class="know">
<h3>Know this first</h3>
<ul>
<li><strong>It writes into Claude Code’s own files:</strong> instructions, skills, hooks, allow rules and a tool, besides a command and two background services. <code>vitrine uninstall</code> takes them out again.</li>
<li><strong>It uses a little of your Claude plan.</strong> A small model reads the first prompts of each new session, and once a month Claude Code audits your instructions.</li>
<li><strong>The page has no password,</strong> and it holds what your sessions did, with any secret their screens showed. Install it only on a computer that you alone use.</li>
</ul>
</div>
</div>
</section>

<section class="stands">
<h2>Where it stands</h2>
<div class="two">
<div><p>Vitrine is early: version ${e(version)}. It was built for one person’s Mac first, and macOS still gets most of the use. On Linux the desktop parts are the least tested. Windows is not supported.</p>
<p>What Vitrine keeps stays in a folder on your computer. There is no account to make, and no server of Vitrine’s own.</p></div>
<div>${
    LICENSE_NAME
      ? `<p>Source available under the <a href="${LICENSE_URL}" rel="noopener">${e(LICENSE_NAME)}</a>: free for non-commercial use.</p>\n`
      : ''
  }<p><a href="${SOURCE}" rel="noopener">The source on GitHub</a> <a href="/changelog/">What changed in each version</a></p></div>
</div>
</section>
</main>`;
}
