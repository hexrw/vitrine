#!/usr/bin/env node
// Vitrine capture runner: drives a headless Chromium through Playwright to
// record a video or take a screenshot. Called by `vitrine record` and
// `vitrine shot`; writes result.json into the output directory.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { renderBand } from './band.mjs';
import { pageLayer } from './layer.mjs';

const opts = JSON.parse(process.argv[2] || '{}');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const result = { ok: false, shots: [], chapters: [], events: [], band: null };
if (opts.readOnly) result.blocked = { total: 0, requests: [] };

// Every Playwright install worth trying, best first: the one named in the
// environment, Vitrine's own, then the project the command was run from.
function playwrightCandidates() {
  const bases = [
    process.env.VITRINE_PLAYWRIGHT_FROM,
    HERE,
    opts.cwd,
    opts.script && path.dirname(opts.script),
  ].filter(Boolean);
  const seen = new Set();
  const found = [];
  for (const base of bases) {
    const require = createRequire(path.join(base, 'noop.js'));
    for (const name of ['playwright', '@playwright/test', 'playwright-core']) {
      try {
        const resolved = require.resolve(name);
        if (seen.has(resolved)) break;
        const mod = require(name);
        if (mod && mod.chromium) {
          seen.add(resolved);
          found.push({ chromium: mod.chromium, from: path.dirname(resolved) });
          break;
        }
      } catch {
        // try the next place
      }
    }
  }
  return found;
}

// Chromium's own words when another browser holds a profile folder.
const PROFILE_LOCKED = /ProcessSingleton|SingletonLock|profile (?:appears to be |is )?(?:already )?in use/i;

// An error whose message says it all: reported without a stack.
const plainError = (message) => Object.assign(new Error(message), { plain: true });

const profileInUse = (dir) => plainError(
  `The profile ${dir} is in use by another browser. Close that browser, or give --profile ` +
  'a folder of its own.');

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
};

let releaseProfile = () => {};

// A second browser on a profile folder does not always fail: Playwright's headless
// shell opens it and silently gets empty storage, so the login is gone. So the
// folder is claimed with a lock file of Vitrine's own, and a folder that a running
// Chrome holds (its SingletonLock names "<host>-<pid>") is refused.
function claimProfile(dir) {
  fs.mkdirSync(dir, { recursive: true });
  let chrome = null;
  try {
    chrome = fs.readlinkSync(path.join(dir, 'SingletonLock'));
  } catch {
    // no Chrome has it open
  }
  const chromePid = chrome ? Number(chrome.split('-').pop()) : 0;
  if (chromePid > 0 && alive(chromePid)) throw profileInUse(dir);
  const lock = path.join(dir, 'vitrine.lock');
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(lock, String(process.pid), { flag: 'wx' });
      releaseProfile = () => fs.rmSync(lock, { force: true });
      return;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const holder = Number(fs.readFileSync(lock, 'utf8'));
      if (holder > 0 && alive(holder)) throw profileInUse(dir);
      fs.rmSync(lock, { force: true });  // left by a run that was killed
    }
  }
  throw profileInUse(dir);
}

// A browser, context and page from the first install and browser that can do
// the job. Recording needs that install's own ffmpeg, so a launch that works
// can still fail when the page is created; the next combination is tried then.
// With a profile the context is persistent: what the script stores (a login,
// cookies, local storage) is still there on the next run.
async function openPage(candidates, recording, viewport) {
  const channels = [{}, { channel: 'chrome' }, { channel: 'chromium' }, { channel: 'msedge' }];
  if (process.env.VITRINE_CHANNEL) channels.unshift({ channel: process.env.VITRINE_CHANNEL });
  const contextOptions = {
    viewport,
    deviceScaleFactor: opts.scale || 1,
    ignoreHTTPSErrors: true,
    baseURL: opts.baseUrl || undefined,
    recordVideo: recording ? { dir: opts.outDir, size: viewport } : undefined,
    // --read-only: a service worker's own requests would pass the route below unseen.
    serviceWorkers: opts.readOnly ? 'block' : undefined,
  };
  if (opts.profile) claimProfile(opts.profile);
  const errors = [];
  for (const candidate of candidates) {
    for (const extra of channels) {
      let browser = null;
      let context = null;
      try {
        const launch = { headless: !opts.headed, slowMo: opts.slowmo || 0, ...extra };
        if (opts.profile) {
          context = await candidate.chromium.launchPersistentContext(opts.profile, {
            ...launch, ...contextOptions,
          });
        } else {
          browser = await candidate.chromium.launch(launch);
          context = await browser.newContext({
            ...contextOptions, storageState: opts.storageState || undefined,
          });
        }
        context.setDefaultTimeout(opts.actionTimeout || 15000);
        context.setDefaultNavigationTimeout(opts.navTimeout || 45000);
        const startedAt = Date.now();
        const page = await context.newPage();
        // a persistent profile opens with a blank page of its own: only the new one is used
        for (const other of context.pages()) {
          if (other === page) continue;
          const video = other.video();
          await other.close().catch(() => {});
          if (video) await video.delete().catch(() => {});
        }
        result.playwright = candidate.from;
        result.browser = extra.channel || 'bundled chromium';
        return { browser, context, page, startedAt };
      } catch (error) {
        if (context) await context.close().catch(() => {});
        if (browser) await browser.close().catch(() => {});
        const message = String((error && error.message) || error);
        const line = message.split('\n')[0];
        if (/storageState|ENOENT.*\.json/i.test(line)) throw error;
        if (opts.profile && PROFILE_LOCKED.test(message)) throw profileInUse(opts.profile);
        errors.push(`${candidate.from} (${extra.channel || 'bundled chromium'}): ${line}`);
      }
    }
  }
  throw new Error(
    'No usable browser. Run `vitrine setup-browser` once to give Vitrine its own.\n  ' +
    errors.join('\n  '));
}

// --read-only: the most blocked requests the result lists; the rest are only counted.
const BLOCKED_LISTED = 50;
const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

// Where a request goes, without its query (which may carry a token): the path on the page's
// own host, the host and path elsewhere.
function placeOf(url, home) {
  try {
    const u = new URL(url);
    return u.host === home ? u.pathname : `${u.host}${u.pathname}`;
  } catch {
    return url.split('?')[0].slice(0, 200);
  }
}

// --read-only: every request that is not GET, HEAD or OPTIONS is aborted for the whole run,
// in every page and frame of the context, and listed (method and where). A route the script
// sets on a page itself runs first and decides for what it matches.
async function blockWrites(context) {
  let home = null;
  try {
    home = new URL(opts.url || opts.baseUrl).host;
  } catch {
    // no page given: every place keeps its host
  }
  await context.route('**/*', (route) => {
    const request = route.request();
    const method = request.method().toUpperCase();
    if (READS.has(method)) return route.fallback();
    result.blocked.total++;
    if (result.blocked.requests.length < BLOCKED_LISTED) {
      result.blocked.requests.push({ method, path: placeOf(request.url(), home) });
    }
    return route.abort('blockedbyclient');
  });
}

// The box Playwright draws over an element as the pointer moves to it, held until
// the press (the layer's own mark takes over then and fades).
const TARGET_BOX =
  'outline: 2px solid #0a84ff; outline-offset: 2px; border-radius: 6px; ' +
  'background: rgb(10 132 255 / .08); animation: none';

// A recording's own layer: the pointer Playwright draws and paces, the marks and
// callouts of layer.mjs in every page and frame, the step texts for the band, and
// a log of every mark with its time and place in the window.
async function prepareRecording(context, page, clock) {
  const pointer = opts.pointer !== false;
  const marks = opts.marks !== false;
  const band = opts.band !== false;
  const state = { caption: '', steps: [], drawnBy: null, renderingBand: false };
  // Playwright's screencast draws its own pointer, gliding to each action's point and
  // waiting for it there; a Playwright without it gets the layer's dot that follows the mouse.
  const native = typeof page.screencast?.showActions === 'function';
  const actions = {
    duration: Math.max(0, opts.pace ?? 450),
    cursor: 'pointer',
    style: { title: 'display: none', highlight: marks ? TARGET_BOX : undefined },
  };
  const show = (p) =>
    pointer && native && !state.renderingBand ? p.screencast.showActions(actions).catch(() => {}) : null;
  state.drawnBy = pointer ? (native ? 'playwright' : 'layer') : null;
  await context.exposeBinding('__vitrineMark', async (source, event) => {
    if (result.events.length >= 2000 || !event || typeof event !== 'object') return;
    const entry = { t: Number(((Date.now() - clock.startedAt) / 1000).toFixed(3)), ...event };
    if (source.page !== page) entry.page = context.pages().indexOf(source.page);
    if (source.frame && source.page && source.frame !== source.page.mainFrame()) {
      entry.frame = true;
      const offset = await frameOffset(source.frame).catch(() => null);
      if (offset) shiftEvent(entry, offset);
    }
    result.events.push(entry);
  });
  await context.exposeFunction('__vitrineCaption', () => (band ? '' : state.caption));
  await context.addInitScript(pageLayer, { marks, caption: !band, pointer: pointer && !native });
  context.on('page', (p) => show(p));
  await show(page);
  // Screenshots taken during the recording show the page only.
  state.hide = async (p, hidden) => {
    await Promise.all(p.frames().map((f) =>
      f.evaluate((h) => window.__vitrineLayer && window.__vitrineLayer.hide(h), hidden).catch(() => {})));
    if (pointer && native) await (hidden ? p.screencast.hideActions().catch(() => {}) : show(p));
  };
  return state;
}

// Where a frame's content starts in the window, for marks made inside iframes.
async function frameOffset(frame) {
  const element = await frame.frameElement();
  const box = await element.boundingBox();
  if (!box) return null;
  const inset = await element.evaluate((el) => {
    const s = getComputedStyle(el);
    return { x: parseFloat(s.borderLeftWidth) + parseFloat(s.paddingLeft),
      y: parseFloat(s.borderTopWidth) + parseFloat(s.paddingTop) };
  });
  return { x: box.x + inset.x, y: box.y + inset.y };
}

function shiftEvent(entry, offset) {
  if (typeof entry.x === 'number') entry.x += offset.x;
  if (typeof entry.y === 'number') entry.y += offset.y;
  if (entry.box && typeof entry.box === 'object') {
    entry.box = { ...entry.box, x: entry.box.x + offset.x, y: entry.box.y + offset.y };
  }
}

const round2 = (n) => Number(n.toFixed(2));

const isBox = (v) => !!v && typeof v === 'object' && typeof v.x === 'number' && typeof v.width === 'number';

// A callout target's box in the window: a box as given, or a locator's or a selector's
// first match, scrolled into view first when asked.
async function boxIn(page, target, scroll) {
  if (isBox(target)) return { x: target.x, y: target.y, width: target.width, height: target.height };
  const locator = (typeof target === 'string' ? page.locator(target) : target).first();
  if (scroll) await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  if (!box) throw new Error(`callout: ${target} has no box on the page (hidden or detached)`);
  return box;
}

function union(boxes) {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  const width = Math.max(...boxes.map((b) => b.x + b.width)) - x;
  const height = Math.max(...boxes.map((b) => b.y + b.height)) - y;
  return { x, y, width, height };
}

// The spot a callout is about: its targets with some of the page around them, at least
// big enough to read in a close-up, inside the window.
function spotAround(boxes, size) {
  let x0 = Math.min(...boxes.map((b) => b.x)) - 24;
  let y0 = Math.min(...boxes.map((b) => b.y)) - 24;
  let x1 = Math.max(...boxes.map((b) => b.x + b.width)) + 24;
  let y1 = Math.max(...boxes.map((b) => b.y + b.height)) + 24;
  const widen = Math.max(0, 240 - (x1 - x0)) / 2;
  const heighten = Math.max(0, 64 - (y1 - y0)) / 2;
  x0 = Math.max(0, x0 - widen);
  x1 = Math.min(size.width, x1 + widen);
  y0 = Math.max(0, y0 - heighten);
  y1 = Math.min(size.height, y1 + heighten);
  return { x: Math.round(x0), y: Math.round(y0), width: Math.round(x1 - x0), height: Math.round(y1 - y0) };
}

// The spot drawn again at `zoom` times its size, sharp (Chromium renders it at that
// scale), as base64 PNG; null where the browser cannot.
async function closeUp(page, region, zoom) {
  try {
    const scroll = await page.evaluate(() => ({ x: window.scrollX, y: window.scrollY }));
    const cdp = await page.context().newCDPSession(page);
    try {
      const { data } = await cdp.send('Page.captureScreenshot', {
        format: 'png',
        clip: { x: region.x + scroll.x, y: region.y + scroll.y, width: region.width, height: region.height, scale: zoom },
      });
      return data;
    } finally {
      await cdp.detach().catch(() => {});
    }
  } catch {
    return null;
  }
}

async function main() {
  const candidates = playwrightCandidates();
  if (!candidates.length) {
    throw new Error(
      'Playwright not found. Run `vitrine setup-browser` once, or run this from a ' +
      'project that has Playwright, or set VITRINE_PLAYWRIGHT_FROM=<project dir>.');
  }
  const recording = opts.mode === 'record';
  const viewport = { width: opts.width || 1280, height: opts.height || 800 };
  result.viewport = viewport;
  const opened = await openPage(candidates, recording, viewport);
  const { browser, page, startedAt } = opened;
  let context = opened.context;
  let failure;
  try {
    if (opts.readOnly) await blockWrites(context);
    const elapsed = () => (Date.now() - startedAt) / 1000;
    const layer = recording ? await prepareRecording(context, page, { startedAt }) : null;
    result.pointer = layer ? layer.drawnBy : null;
    result.pageErrors = [];
    page.on('pageerror', (error) => result.pageErrors.push(String(error.message || error).slice(0, 300)));

    let shotCount = 0;
    const takeShot = async (title, options = {}) => {
      const file = path.join(opts.outDir, `shot-${++shotCount}.png`);
      if (layer) await layer.hide(page, true);
      try {
        if (options.selector) {
          await page.locator(options.selector).first().screenshot({ path: file });
        } else {
          await page.screenshot({ path: file, fullPage: !!options.fullPage, clip: options.clip || undefined });
        }
      } finally {
        if (layer) await layer.hide(page, false);
      }
      const size = page.viewportSize();
      result.shots.push({
        path: file, title: title || `Screenshot ${shotCount}`, caption: options.caption || null,
        what: options.selector ? `element ${options.selector}` : options.fullPage ? 'full page'
          : options.clip ? 'clipped' : `${size.width}x${size.height} window`,
      });
      return file;
    };
    const step = async (label) => {
      const text = typeof label === 'string' ? label.trim() : '';
      const t = round2(elapsed());
      result.chapters.push({ t, label: text });
      if (layer) {
        layer.caption = text;
        layer.steps.push({ t, label: text });
        if (opts.band === false) {
          await page.evaluate((l) => window.__vitrineLayer && window.__vitrineLayer.caption(l), text)
            .catch(() => {});
        }
      }
      await page.waitForTimeout(recording ? (opts.stepHold ?? 900) : 0);
    };
    const pause = (ms) => page.waitForTimeout(ms);
    // A popup about one or more elements, the rest of the page dimmed and their spot
    // cut out; a spot small enough to enlarge is shown as a magnified close-up with the
    // targets outlined and the card under it. Held long enough to read, then taken away.
    const callout = async (target, text, options = {}) => {
      if (!layer) return;
      const targets = Array.isArray(target) ? target : [target];
      if (targets.length === 0 || targets.some((t) => !t)) {
        throw new Error('callout(target, text): give a locator, a CSS selector or { x, y, width, height }, or a list of them');
      }
      const first = options.around ?? targets[0];
      const on = isBox(first) ? page : (typeof first === 'string' ? page.locator(first) : first).first().page();
      await boxIn(on, first, true);
      const boxes = [];
      for (const t of targets) boxes.push(await boxIn(on, t, false));
      const size = on.viewportSize() || viewport;
      const around = options.around ? await boxIn(on, options.around, false) : null;
      // a close-up shows some of the page around its targets; in place, the cut fits them
      const spot = around ?? spotAround(boxes, size);
      const most = options.zoom === false ? 1 : Number(options.zoom) || 2;
      const fit = Math.min(most, (size.width * 0.9) / spot.width, (size.height * 0.56) / spot.height);
      const zoom = fit >= 1.25 ? Number(fit.toFixed(2)) : 0;
      const region = zoom ? spot : (around ?? union(boxes));
      let image = null;
      if (zoom) {
        await layer.hide(on, true);
        try {
          image = await closeUp(on, region, zoom);
        } finally {
          await layer.hide(on, false);
        }
      }
      const words = typeof text === 'string' ? text : text == null ? '' : String(text);
      const title = options.title ? String(options.title) : '';
      const spec = {
        region, targets: boxes, title, text: words, image, zoom: image ? zoom : 0,
        tone: options.tone === 'issue' ? 'issue' : 'note', placement: options.placement || null,
      };
      const shown = await on.evaluate((s) => window.__vitrineLayer ? window.__vitrineLayer.callout(s) : null, spec)
        .catch(() => null);
      result.events.push({
        t: round2(elapsed()), type: 'callout', region, targets: boxes, zoom: spec.zoom, text: words,
        shown: !!shown, mode: shown ? shown.mode : null, popup: shown ? shown.popup : null, lens: shown ? shown.lens : null,
      });
      // long enough to read: about 25 characters a second, 2 to 6 seconds, a bit more for a close-up
      const reading = 1200 + (title.length + words.length) * 40 + (spec.zoom ? 800 : 0);
      await on.waitForTimeout(options.hold ?? Math.min(6000, Math.max(2000, reading)));
      await on.evaluate(() => window.__vitrineLayer && window.__vitrineLayer.callout(null)).catch(() => {});
      await on.waitForTimeout(150);
    };

    try {
      const helpers = { page, context, browser: context.browser(), step, shot: takeShot, pause, callout };
      let run = null;
      if (opts.script) {
        const mod = await import(pathToFileURL(opts.script).href);
        run = mod.default || mod.run;
        if (typeof run !== 'function') {
          throw new Error(`${opts.script} must export a default async function ({ page, step, shot, pause, callout })`);
        }
        // routes and cookies that must be in place before the first page load
        if (typeof mod.setup === 'function') await mod.setup(helpers);
      }
      if (opts.url) {
        await page.goto(opts.url, { waitUntil: 'load', timeout: opts.navTimeout || 45000 });
        // let a client-rendered page fetch its data; capped, since some apps never go quiet
        await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
        result.lead = Number(Math.max(0, elapsed() - 0.3).toFixed(2));
      }
      if (run) {
        await run(helpers);
      } else if (recording) {
        await page.waitForTimeout((opts.seconds || 3) * 1000);
      }
      if (opts.wait) await page.waitForTimeout(opts.wait);
      if (opts.mode === 'shot') {
        await takeShot(opts.title, { selector: opts.selector, fullPage: opts.full, clip: opts.clip });
      }
      if (recording && opts.crop) {
        result.crop = opts.crop;
      } else if (recording && opts.cropSelector) {
        const box = await page.locator(opts.cropSelector).first().boundingBox();
        if (box) {
          const pad = 8;
          const x = Math.max(0, Math.floor(box.x - pad));
          const y = Math.max(0, Math.floor(box.y - pad));
          result.crop = {
            x, y,
            w: Math.min(viewport.width - x, Math.ceil(box.width + pad * 2)),
            h: Math.min(viewport.height - y, Math.ceil(box.height + pad * 2)),
          };
        }
      }
      if (recording) await page.waitForTimeout(900);
      result.seconds = Number(elapsed().toFixed(2));
      if (layer && opts.band !== false) {
        // the video's width once converted: ffmpeg's crop and libx264 want even sizes
        const width = result.crop ? result.crop.w - (result.crop.w % 2) : viewport.width - (viewport.width % 2);
        layer.renderingBand = true;
        result.band = await renderBand(context, { width, steps: layer.steps, dir: opts.outDir });
      }
    } catch (error) {
      failure = error;
      result.url = page.url();
    }
    const video = recording ? page.video() : null;
    await context.close();
    context = null;
    if (video) result.video = await video.path();
  } finally {
    if (context) await context.close().catch(() => {});
    if (browser) await browser.close().catch(() => {});
  }
  if (failure) throw failure;
  result.ok = true;
}

const timer = setTimeout(() => {
  releaseProfile();
  result.error = `timed out after ${opts.timeout || 180}s`;
  fs.writeFileSync(path.join(opts.outDir, 'result.json'), JSON.stringify(result));
  process.exit(3);
}, (opts.timeout || 180) * 1000);

main()
  .catch((error) => {
    result.error = error && error.plain ? error.message : String((error && error.stack) || error);
  })
  .finally(() => {
    clearTimeout(timer);
    releaseProfile();
    fs.writeFileSync(path.join(opts.outDir, 'result.json'), JSON.stringify(result));
    process.exit(result.ok ? 0 : 1);
  });
