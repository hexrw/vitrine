// Takes the first page's screenshots, and the clip of its phone, from the end-to-end tests' server, whose sessions are invented.
// They are written beside this file as WebP and MP4 (cwebp and ffmpeg have to be installed), the PNGs to OUT_FOLDER. Run
// it with Node beside a server started by hand (docs/releasing.md, "The docs site"):
//
//   VITRINE_HOST=127.0.0.1 VITRINE_PORT=47811 VITRINE_E2E_CONTROL_PORT=47812 \
//     scripts/pinned-bun tests/e2e/server.ts
//   node site/pictures/take.mjs http://127.0.0.1:47811 /tmp/profile /tmp/out
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { chromium } from 'playwright';

const [base, profile, out] = process.argv.slice(2);
if (!base || !profile || !out) throw new Error('take.mjs SERVER PROFILE_FOLDER OUT_FOLDER');
mkdirSync(out, { recursive: true });

/** The test server draws a few names only; each stands for one of the app's own icons here. */
const ICONS = {
  'lucide:bug': 'shopping-cart',
  'lucide:rocket': 'gift',
  'lucide:house': 'search',
  'lucide:database-zap': 'receipt',
  'lucide:bug-off': 'truck',
  'tabler:bug': 'gauge',
  'tabler:database': 'mail',
};
const icons = {};
for (const [name, file] of Object.entries(ICONS)) {
  const at = join(import.meta.dirname, `../../web/node_modules/lucide-react/dist/esm/icons/${file}.mjs`);
  const data = await import(at);
  const body = data.__iconData.node
    .map(([tag, { key: _, ...attrs }]) => `<${tag} ${Object.entries(attrs).map(([k, v]) => `${k}="${v}"`).join(' ')}/>`)
    .join('');
  icons[name] = {
    body: `<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</g>`,
    width: 24,
    height: 24,
  };
}

const context = await chromium.launchPersistentContext(profile, {
  headless: true,
  baseURL: base,
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  locale: 'en-US',
  reducedMotion: 'reduce',
  args: ['--disable-webgl', '--disable-webgl2'],
});
await context.route('**/api/icons?*', (route) => {
  const names = new URL(route.request().url()).searchParams.get('names')?.split(',') ?? [];
  return route.fulfill({
    json: { icons: Object.fromEntries(names.map((n) => [n, icons[n] ?? null])), pending: [] },
  });
});
const page = context.pages()[0] ?? (await context.newPage());

// The seeded session the Overview shows (tests/e2e/fixture.ts): its evidence is plain test shapes,
// and its total falls when a coupon is removed. On the pictures the evidence is a shop's cart, drawn
// here, and the total rises.
const SHOWN = 'e2e00000-0000-4000-8000-00000000ca47';
const cartPage = (coupon, total) => `<!doctype html><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0}body{width:960px;height:600px;padding:44px 56px;background:#f4f7f2;color:#1c2b22;font:20px/1.4 -apple-system,Helvetica,Arial,sans-serif}
h1{font-size:40px;letter-spacing:-.02em;margin-bottom:28px}.w{display:grid;grid-template-columns:1fr 340px;gap:36px;align-items:start}
.l{display:grid;grid-template-columns:92px 1fr auto;gap:20px;align-items:center;margin-bottom:18px;background:#fff;padding:16px;border-radius:12px}.p{width:92px;height:92px;border-radius:8px}
.s{background:#fff;border-radius:12px;padding:24px}.r{display:flex;justify-content:space-between;margin-bottom:12px}.t{font-size:32px;font-weight:700;margin:18px 0 20px}.b{background:#1f6b45;color:#fff;text-align:center;padding:14px;border-radius:8px;font-weight:600}small{color:#55655b;font-size:16px}
</style><h1>Your cart</h1><div class="w"><div><div class="l"><i class="p" style="background:#c9d8c5"></i><div><b>Linen napkins</b><br><small>Set of four</small></div>18.00</div><div class="l"><i class="p" style="background:#b98d5f"></i><div><b>Olive wood board</b><br><small>30 cm</small></div>24.00</div></div>
<div class="s"><div class="r"><span>Subtotal</span><span>42.00</span></div>${coupon ? '<div class="r"><span>SAVE15 <small>Remove</small></span><span>-6.30</span></div>' : '<div class="r"><small>Coupon removed</small></div>'}<div class="r t"><span>Total</span><span>${total}</span></div><div class="b">Check out</div></div></div>`;
const drawn = {};
{
  const shop = await context.newPage();
  await shop.setViewportSize({ width: 960, height: 600 });
  for (const [name, html] of [
    ['before', cartPage(false, '35.70')],
    ['after', cartPage(false, '42.00')],
    ['poster', cartPage(true, '35.70')],
  ]) {
    await shop.setContent(html);
    drawn[name] = await shop.screenshot({ type: 'jpeg', quality: 92 });
  }
  await shop.close();
}
/** The two answers of the server that are changed on the way to the page. */
const dress = async (to) => {
  await to.route(new RegExp(`/files/${SHOWN}/.*(thumb|poster)\\.jpg`), (route) => {
    const url = route.request().url();
    const body = drawn[/poster/.test(url) ? 'poster' : /before/.test(url) ? 'before' : 'after'];
    return route.fulfill({ body, contentType: 'image/jpeg' });
  });
  await to.route(new RegExp(`/api/sessions/${SHOWN}(/activity)?$`), async (route) => {
    const res = await route.fetch();
    const text = (await res.text())
      .replace(/42\.00|35\.70/g, (n) => (n === '42.00' ? '35.70' : '42.00'))
      .replaceAll('total drops', 'total rises');
    return route.fulfill({ response: res, body: text });
  });
};
await dress(context);
const api = context.request;
const json = async (res) => (await res).json();
const { token } = await json(api.get('/api/hosted-sessions/token'));
const headers = { 'X-Vitrine-Token': token };
const { projects } = await json(api.get('/api/projects'));
const shop = projects.find((p) => p.name === 'shop').roots[0].path;
const root = dirname(dirname(shop));
const folder = join(root, 'claude', 'projects', shop.replace(/[^A-Za-z0-9-]/g, '-'));
mkdirSync(folder, { recursive: true });
// The secret Claude Code's hooks carry is made at the first request that needs it.
await api.post('/api/hooks/PermissionRequest', { data: {} });
const secret = readFileSync(join(root, 'vitrine', 'hooks', 'token'), 'utf8').trim();
const list = async () => (await json(api.get('/api/hosted-sessions', { headers }))).sessions;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Starts a session with a conversation: each entry of `talk` is a line, with how many seconds ago it
 * was; `spent` is what the session used on the days before, in millions of tokens.
 */
async function start(title, icon, color, spent, talk) {
  const old = (await list()).find((s) => s.title === title);
  if (old) return { id: old.id, sid: old.claudeSessionId };
  const res = await api.post('/api/hosted-sessions', {
    headers,
    data: { cwd: shop, title, cols: 100, rows: 30 },
  });
  const { session } = await res.json();
  let sid = null;
  for (let i = 0; i < 100 && !sid; i++) {
    await wait(100);
    sid = (await list()).find((s) => s.id === session.id)?.claudeSessionId ?? null;
  }
  const common = { sessionId: sid, cwd: shop, isSidechain: false, parentUuid: null };
  const lines = [];
  let n = 0;
  for (const [ago, kind, ...rest] of talk) {
    n++;
    const at = { ...common, uuid: `${sid}-${n}`, timestamp: new Date(Date.now() - ago * 1000).toISOString() };
    if (kind === 'me') {
      lines.push({ ...at, type: 'user', promptSource: 'typed', origin: { kind: 'human' }, message: { role: 'user', content: rest[0] } });
      continue;
    }
    const block =
      kind === 'said'
        ? { type: 'text', text: rest[0] }
        : { type: 'tool_use', id: `t${n}-${sid}`, name: rest[0], input: rest[1] };
    lines.push({
      ...at,
      type: 'assistant',
      requestId: `r${n}`,
      message: { role: 'assistant', type: 'message', id: `m${n}-${sid}`, model: 'claude-opus-5-5', stop_reason: kind === 'said' ? 'end_turn' : 'tool_use', content: [block], usage: { input_tokens: 400 * n, output_tokens: 700, cache_read_input_tokens: 21_000 } },
    });
    if (kind === 'tool' && rest[2] !== undefined) {
      lines.push({ ...at, uuid: `${at.uuid}-r`, type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: block.id, content: rest[2], is_error: false }] }, toolUseResult: { stdout: rest[2], stderr: '', interrupted: false, isImage: false } });
    }
  }
  // Days before today, for the usage page alone: work this conversation did earlier.
  const earlier = spent.flatMap((million, i) => [{
    ...common,
    uuid: `${sid}-day-${i}`,
    timestamp: new Date(Date.now() - (i + 1) * 86_400_000).toISOString(),
    type: 'assistant',
    requestId: `d${i}`,
    message: { role: 'assistant', type: 'message', id: `d${i}-${sid}`, model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done for today.' }], usage: { input_tokens: 9_000, output_tokens: Math.round(million * 9_000), cache_read_input_tokens: Math.round(million * 1_000_000) } },
  }, {
    ...common,
    uuid: `${sid}-day-${i}-asked`,
    timestamp: new Date(Date.now() - (i + 1) * 86_400_000 - million * 900_000).toISOString(),
    type: 'user',
    promptSource: 'typed',
    origin: { kind: 'human' },
    message: { role: 'user', content: 'Go on with it.' },
  }]);
  const file = join(folder, `${sid}.jsonl`);
  writeFileSync(file, [...earlier.reverse(), ...lines].map((l) => `${JSON.stringify(l)}\n`).join(''));
  const last = Date.now() / 1000 - (talk.at(-1)?.[0] ?? 0);
  utimesSync(file, last, last);
  // The session is known to the pages once its file has been read.
  let put;
  for (let i = 0; i < 40 && !put?.ok(); i++) {
    if (i > 0) await wait(250);
    put = await api.put(`/api/sessions/${sid}/icon`, {
      headers: { ...headers, origin: base },
      data: { name: icon, color },
    });
  }
  if (!put.ok()) console.error(`no icon for ${title}: ${put.status()} ${await put.text()}`);
  return { id: session.id, sid };
}

/** Claude Code's own request to the owner, held open until this script ends. */
const ask = (sid, tool_name, tool_input) =>
  void api
    .post('/api/hooks/PermissionRequest', {
      headers: { 'X-Vitrine-Hook': secret },
      timeout: 600_000,
      data: { session_id: sid, transcript_path: join(folder, `${sid}.jsonl`), cwd: shop, hook_event_name: 'PermissionRequest', permission_mode: 'default', permission_suggestions: [], tool_name, tool_input },
    })
    .catch(() => {});

await start('Send the receipt by e-mail', 'tabler:database', 'olive', [1.2, 3.1, 0, 2.2, 0, 0.8], [
  [9000, 'me', 'Customers ask for their receipt by e-mail. Add it to the order page.'],
  [8800, 'said', 'The order page has a **Send receipt** button now. It sends the same PDF the page shows.'],
]);
await start('Shorter addresses for products', 'lucide:house', 'teal', [2.4, 0, 1.9, 4.2, 1.1], [
  [7000, 'me', 'Product addresses carry an id nobody can read. Use the name.'],
  [6800, 'said', 'Every product opens at its name, and the old addresses lead to the new ones.'],
]);
await start('Delivery days on the order page', 'lucide:bug-off', 'gold', [3.3, 2.7, 1.4], [
  [5400, 'me', 'Show the delivery day on the order page, for the address chosen.'],
  [5200, 'said', 'The order page shows the day, and says when there is no delivery on a holiday.'],
]);
const speed = await start('Find what slows the product list', 'tabler:bug', 'green', [6.1, 1.8], [
  [1500, 'me', 'The product list takes four seconds. Find out why.'],
  [1300, 'tool', 'Bash', { command: 'bun run bench list', description: 'Time the product list' }, 'list: 4.1 s, 312 queries'],
  [1200, 'said', 'One query runs for each product. I am joining the prices into the first one.'],
]);
const gift = await start('Add a gift message to checkout', 'lucide:rocket', 'pink', [2.9, 4.4, 5.2, 0, 1.6, 3.7], [
  [2100, 'me', 'Let a customer write a short message for a gift, at checkout.'],
  [1700, 'tool', 'Edit', { file_path: join(shop, 'src/checkout/gift.ts'), old_string: 'note: null', new_string: 'note: message.trim()' }, 'ok'],
  [1500, 'said', 'The field is in place, with 200 characters at most. The database needs a column for it.'],
]);
const cart = await start('Cart total with a coupon', 'lucide:bug', 'blue', [1.7, 3.6], [
  [900, 'me', 'The total is wrong when a coupon is used. Find out why and fix it.'],
  [860, 'tool', 'Read', { file_path: join(shop, 'src/cart/total.ts') }, 'export function total(cart) { ... }'],
  [850, 'tool', 'Grep', { pattern: 'coupon', path: join(shop, 'src') }, 'src/cart/total.ts\nsrc/cart/line.ts'],
  [800, 'tool', 'Bash', { command: 'bun test cart', description: 'Run the cart tests' }, '13 pass\n1 fail'],
  [700, 'said', 'The cart takes the coupon off twice: once per line in `src/cart/line.ts`, and once more at the end in `src/cart/total.ts`.\n\n| | Total |\n|---|---|\n| Shown now | 28.40 |\n| Taken off once | 35.70 |\n\nA test for it fails now, as it should. I can take the second one out:'],
  [690, 'tool', 'Edit', { file_path: join(shop, 'src/cart/total.ts'), old_string: '  const sum = lines.reduce(add, 0);\n  return sum - coupon.amount;', new_string: '  // Each line has the coupon taken off already.\n  return lines.reduce(add, 0);' }, 'ok'],
  [600, 'said', 'One thing is yours to decide before I finish: receipts take the coupon off before tax, the cart after it.'],
]);
/** What the tests' stand-in for Claude Code does on a word: `busy N` works, `ask` waits on the owner. */
const tell = async (one, text) => {
  const res = await api.post(`/api/hosted-sessions/${one.id}/chat/prompt`, {
    headers: { ...headers, origin: base },
    data: { text, sendId: crypto.randomUUID() },
  });
  if (!res.ok()) console.error(`${text}: ${res.status()} ${await res.text()}`);
};
await tell(speed, 'busy 900');
await tell(gift, 'ask');
await tell(cart, 'ask');
await wait(1500);
// The stand-in waits with words of its own; these are Claude Code's.
for (const name of readdirSync(join(root, 'claude', 'sessions'))) {
  const file = join(root, 'claude', 'sessions', name);
  const live = JSON.parse(readFileSync(file, 'utf8'));
  const waits = { [cart.sid]: 'input needed', [gift.sid]: 'permission prompt' }[live.sessionId];
  if (waits) writeFileSync(file, JSON.stringify({ ...live, waitingFor: waits }));
}
// A seeded routine that names the test's temporary folder.
const { routines = [] } = await json(api.get('/api/routines', { headers }));
for (const one of routines.filter((r) => r.name === 'Weekly dependency check')) {
  await api.delete(`/api/routines/${one.id}`, { headers: { ...headers, origin: base } });
}
await api.post('/api/hosted-sessions/chat/hooks/install', { headers: { ...headers, origin: base } });
const askCart = () => ask(cart.sid, 'AskUserQuestion', {
  questions: [
    {
      question: 'Should the coupon come off before tax or after it?',
      header: 'Coupon',
      multiSelect: false,
      options: [
        { label: 'Before tax', description: 'As the receipts do it now.' },
        { label: 'After tax', description: 'The customer pays a little more.' },
      ],
    },
  ],
});
askCart();
await wait(300);
ask(gift.sid, 'Bash', { command: 'bun run migrate --name gift-message', description: 'Add the column for the gift message' });
await wait(1500);

const look = process.argv[5]?.split(',');
const wanted = (name) => !look || look.includes(name);
/** A page at a desk's size, and in a window as narrow as a tablet, whose words stay readable there. */
const SIZES = { '': { width: 1440, height: 900 }, '-mid': { width: 1024, height: 720 } };
async function both(name, prepare) {
  if (!wanted(name)) return;
  for (const [size, viewport] of Object.entries(SIZES)) {
    for (const theme of ['light', 'dark']) {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await prepare();
      await wait(1200);
      const file = `${name}${size}-${theme}`;
      const png = join(out, `${file}.png`);
      await page.screenshot({ path: png });
      execFileSync('cwebp', ['-quiet', '-q', '80', '-m', '6', png, '-o', join(import.meta.dirname, `${file}.webp`)]);
    }
  }
}
/** Whether the list of sessions stands beside the page. */
async function foldList(folded = true) {
  await wait(700);
  const listed = await page.getByText('Shorter addresses for products').first().isVisible();
  if (listed === folded) await page.keyboard.press('Meta+b');
}
await both('sessions', async () => {
  await page.goto(`/sessions/${cart.id}`);
  const chat = page.getByRole('radiogroup', { name: 'Chat or terminal' }).getByRole('radio', { name: 'Chat' });
  await chat.click({ timeout: 5000 }).catch(() => {});
  await foldList(false);
});
await both('todo', async () => {
  await page.goto('/todo');
  await foldList();
});
await both('usage', async () => {
  await page.goto('/usage');
  await foldList();
});
await both('start', async () => {
  await page.goto(`/sessions/${speed.id}`);
  await foldList(false);
  await page.getByRole('button', { name: 'New session' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox').first().fill('Show the price without tax beside the total in the cart.');
});
await both('overview', async () => {
  await page.goto(`/s/${SHOWN}`);
  await foldList();
});
// The phone: a still for each theme, and a silent clip of a question answered there, made of
// screenshots so that it is as sharp as they are.
/** Claude Code after the answer: it works again, and says what it did. Returns what puts it back. */
const goOn = () => {
  const lives = join(root, 'claude', 'sessions');
  const live = readdirSync(lives)
    .map((name) => join(lives, name))
    .find((file) => JSON.parse(readFileSync(file, 'utf8')).sessionId === cart.sid);
  const talk = join(folder, `${cart.sid}.jsonl`);
  const was = [readFileSync(live, 'utf8'), readFileSync(talk, 'utf8')];
  const { waitingFor: _, ...rest } = JSON.parse(was[0]);
  writeFileSync(live, JSON.stringify({ ...rest, status: 'busy', updatedAt: Date.now(), statusUpdatedAt: Date.now() }));
  const say = (n, content, stop) => ({
    sessionId: cart.sid, cwd: shop, isSidechain: false, parentUuid: null, uuid: `${cart.sid}-on-${n}`,
    timestamp: new Date().toISOString(), type: 'assistant', requestId: `on${n}`,
    message: { role: 'assistant', type: 'message', id: `on${n}-${cart.sid}`, model: 'claude-opus-5-5', stop_reason: stop, content: [content], usage: { input_tokens: 900, output_tokens: 300, cache_read_input_tokens: 21_000 } },
  });
  const add = (...lines) => writeFileSync(talk, lines.map((l) => `${JSON.stringify(l)}\n`).join(''), { flag: 'a' });
  const run = { type: 'tool_use', id: `on-${cart.sid}`, name: 'Bash', input: { command: 'bun test cart', description: 'Run the cart tests' } };
  setTimeout(() => add(
    say(1, run, 'tool_use'),
    { sessionId: cart.sid, cwd: shop, isSidechain: false, parentUuid: null, uuid: `${cart.sid}-on-2`, timestamp: new Date().toISOString(), type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: run.id, content: '14 pass\n0 fail', is_error: false }] }, toolUseResult: { stdout: '14 pass\n0 fail', stderr: '', interrupted: false, isImage: false } },
  ), 700);
  setTimeout(() => add(say(3, { type: 'text', text: 'Before tax it is. The coupon comes off once, and the cart and the receipt agree.' }, 'end_turn')), 1500);
  return () => {
    writeFileSync(live, was[0]);
    writeFileSync(talk, was[1]);
  };
};
/**
 * The frames that show the page at rest: one unlike both its neighbours was caught while the page was
 * being drawn.
 */
const settled = (frames) => {
  const bytes = frames.map((f) => readFileSync(f.file));
  const same = (a, b) => bytes[a] !== undefined && bytes[b] !== undefined && bytes[a].equals(bytes[b]);
  return frames.filter((_, i) => same(i, i - 1) || same(i, i + 1));
};
const touch = await chromium.launch({ headless: true, args: ['--disable-webgl', '--disable-webgl2'] });
for (const theme of wanted('phone') ? ['light', 'dark'] : []) {
  const hand = await touch.newContext({
    baseURL: base,
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: 'en-US',
    colorScheme: theme,
    reducedMotion: 'reduce',
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  });
  await hand.route('**/api/icons?*', (route) => {
    const names = new URL(route.request().url()).searchParams.get('names')?.split(',') ?? [];
    return route.fulfill({
      json: { icons: Object.fromEntries(names.map((n) => [n, icons[n] ?? null])), pending: [] },
    });
  });
  await dress(hand);
  const p = await hand.newPage();
  // The same pages as the desk's pictures, as the app shows them on a phone.
  await p.setViewportSize({ width: 390, height: 600 });
  for (const [name, at] of [['sessions', '/sessions'], ['start', '/sessions'], ['todo', '/todo'], ['usage', '/usage'], ['overview', `/s/${SHOWN}`]]) {
    await p.goto(at);
    await wait(1200);
    if (name === 'start') {
      await p.getByRole('button', { name: 'New session' }).first().tap();
      await p.getByRole('dialog').getByRole('textbox').first().fill('Show the price without tax beside the total in the cart.');
      await wait(700);
    }
    const png = join(out, `${name}-hand-${theme}.png`);
    await p.screenshot({ path: png });
    execFileSync('cwebp', ['-quiet', '-q', '80', '-m', '6', png, '-o', join(import.meta.dirname, `${name}-hand-${theme}.webp`)]);
  }
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto('/sessions');
  const row = p.getByText('Cart total with a coupon').first();
  await row.waitFor();
  await wait(1500);
  const frames = [];
  let on = true;
  const film = (async () => {
    while (on) {
      const file = join(out, `phone-${theme}-${String(frames.length).padStart(4, '0')}.jpg`);
      const at = Date.now();
      await p.screenshot({ path: file, type: 'jpeg', quality: 95 });
      frames.push({ file, at });
    }
  })();
  await wait(1200);
  await row.tap();
  const choice = p.getByRole('radio', { name: /Before tax/ }).first();
  await choice.waitFor({ timeout: 15_000 });
  await wait(1800);
  const still = join(out, `phone-${theme}.png`);
  const stood = Date.now();
  await choice.tap();
  await wait(900);
  await p.getByRole('button', { name: 'Send answers' }).first().tap();
  const waiting = goOn();
  await wait(4200);
  on = false;
  await film;
  const shown = settled(frames);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', shown.findLast((f) => f.at < stood).file, still]);
  execFileSync('cwebp', ['-quiet', '-q', '80', '-m', '6', still, '-o', join(import.meta.dirname, `phone-${theme}.webp`)]);
  const list = join(out, `phone-${theme}.txt`);
  writeFileSync(
    list,
    shown.map((f, i) => `file '${f.file}'\nduration ${(((shown[i + 1]?.at ?? f.at + 900) - f.at) / 1000).toFixed(3)}\n`).join(''),
  );
  execFileSync('ffmpeg', [
    ...['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-an'],
    ...['-vf', 'fps=30,scale=780:-2:in_range=full:out_range=tv,format=yuv420p', '-color_range', 'tv', '-c:v', 'libx264', '-preset', 'veryslow', '-crf', '26'],
    ...['-movflags', '+faststart', join(import.meta.dirname, `phone-${theme}.mp4`)],
  ]);
  console.log(`phone-${theme}: ${shown.length} of ${frames.length} frames`);
  await hand.close();
  waiting();
  // The question was answered: Claude Code asks it again for the next theme.
  askCart();
  await wait(800);
}
await touch.close();
await context.close();
process.exit(0);
