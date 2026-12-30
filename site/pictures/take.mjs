// Takes the first page's screenshots from the end-to-end tests' server, whose sessions are invented.
// They are written beside this file as WebP (cwebp has to be installed), the PNGs to OUT_FOLDER. Run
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

await start('Send the receipt by e-mail', 'tabler:database', 'violet', [1.2, 3.1, 0, 2.2, 0, 0.8], [
  [9000, 'me', 'Customers ask for their receipt by e-mail. Add it to the order page.'],
  [8800, 'said', 'The order page has a **Send receipt** button now. It sends the same PDF the page shows.'],
]);
await start('Shorter addresses for products', 'lucide:house', 'teal', [2.4, 0, 1.9, 4.2, 1.1], [
  [7000, 'me', 'Product addresses carry an id nobody can read. Use the name.'],
  [6800, 'said', 'Every product opens at its name, and the old addresses lead to the new ones.'],
]);
await start('Delivery days on the order page', 'lucide:bug-off', 'cyan', [3.3, 2.7, 1.4], [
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
ask(gift.sid, 'Bash', { command: 'bun run migrate --name gift-message', description: 'Add the column for the gift message' });
await wait(300);
ask(cart.sid, 'AskUserQuestion', {
  questions: [
    {
      question: 'Should the coupon come off before tax or after it?',
      header: 'Coupon',
      multiSelect: false,
      options: [
        { label: 'Before tax', description: 'As the receipts do it now.' },
        { label: 'After tax', description: 'The customer pays a little less.' },
      ],
    },
  ],
});
await wait(1500);

const look = process.argv[5]?.split(',');
const wanted = (name) => !look || look.includes(name);
async function both(name, prepare) {
  if (!wanted(name)) return;
  for (const theme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await prepare();
    await wait(1200);
    const png = join(out, `${name}-${theme}.png`);
    await page.screenshot({ path: png });
    execFileSync('cwebp', ['-quiet', '-q', '80', '-m', '6', png, '-o', join(import.meta.dirname, `${name}-${theme}.webp`)]);
  }
}
/** Whether the list of sessions stands beside the page. */
async function foldList(folded = true) {
  await wait(700);
  const listed = await page.getByText('Shorter addresses for products').first().isVisible();
  if (listed === folded) await page.keyboard.press('Meta+b');
}
await both('sessions', async () => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/sessions/${cart.id}`);
  const chat = page.getByRole('radiogroup', { name: 'Chat or terminal' }).getByRole('radio', { name: 'Chat' });
  await chat.click({ timeout: 5000 }).catch(() => {});
  await foldList(false);
});
await both('todo', async () => {
  await page.setViewportSize({ width: 1000, height: 540 });
  await page.goto('/todo');
  await foldList();
});
await both('usage', async () => {
  await page.setViewportSize({ width: 1000, height: 640 });
  await page.goto('/usage');
  await foldList();
});
await both('phone', async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/sessions/${cart.id}`);
});
await context.close();
process.exit(0);
