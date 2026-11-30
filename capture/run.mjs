#!/usr/bin/env node
// Vitrine capture runner: drives a headless Chromium through Playwright to
// record a video or take a screenshot. Called by `vitrine record` and
// `vitrine shot`; writes result.json into the output directory.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const opts = JSON.parse(process.argv[2] || '{}');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const result = { ok: false, shots: [], chapters: [] };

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

// Runs inside the page: a visible cursor, click ripples and a caption bar,
// because a headless recording shows neither the pointer nor what a step is for.
function overlay(config) {
  if (window.top !== window) return;
  const install = () => {
    if (!document.documentElement || document.getElementById('__vitrine')) return;
    const root = document.createElement('div');
    root.id = '__vitrine';
    root.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;';
    const dot = document.createElement('div');
    dot.style.cssText =
      'position:absolute;left:-40px;top:-40px;width:18px;height:18px;margin:-9px 0 0 -9px;' +
      'border-radius:50%;background:rgba(255,80,60,.55);border:2px solid #fff;' +
      'box-shadow:0 0 0 1px rgba(0,0,0,.35);transition:transform .12s ease-out;';
    const caption = document.createElement('div');
    caption.style.cssText =
      'position:absolute;left:50%;bottom:18px;transform:translateX(-50%);max-width:80%;' +
      'padding:8px 16px;border-radius:8px;background:rgba(17,17,20,.88);color:#fff;' +
      'font:600 15px/1.35 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;' +
      'text-align:center;display:none;box-shadow:0 4px 18px rgba(0,0,0,.3);';
    if (config.cursor) root.appendChild(dot);
    root.appendChild(caption);
    document.documentElement.appendChild(root);
    document.addEventListener('mousemove', (e) => {
      dot.style.left = e.clientX + 'px';
      dot.style.top = e.clientY + 'px';
    }, true);
    document.addEventListener('mousedown', () => { dot.style.transform = 'scale(1.9)'; }, true);
    document.addEventListener('mouseup', () => { dot.style.transform = 'scale(1)'; }, true);
    window.__vitrineSetCaption = (text) => {
      caption.textContent = text || '';
      caption.style.display = text ? 'block' : 'none';
    };
    window.__vitrineHide = (hidden) => { root.style.display = hidden ? 'none' : 'block'; };
    if (window.__vitrineCaption) {
      window.__vitrineCaption().then(window.__vitrineSetCaption).catch(() => {});
    }
  };
  install();
  document.addEventListener('DOMContentLoaded', install);
}

// A browser, context and page from the first install and browser that can do
// the job. Recording needs that install's own ffmpeg, so a launch that works
// can still fail when the page is created; the next combination is tried then.
async function openPage(candidates, recording, viewport, getCaption) {
  const channels = [{}, { channel: 'chrome' }, { channel: 'chromium' }, { channel: 'msedge' }];
  if (process.env.VITRINE_CHANNEL) channels.unshift({ channel: process.env.VITRINE_CHANNEL });
  const errors = [];
  for (const candidate of candidates) {
    for (const extra of channels) {
      let browser;
      try {
        browser = await candidate.chromium.launch({
          headless: !opts.headed, slowMo: opts.slowmo || 0, ...extra,
        });
        const context = await browser.newContext({
          viewport,
          deviceScaleFactor: opts.scale || 1,
          ignoreHTTPSErrors: true,
          baseURL: opts.baseUrl || undefined,
          storageState: opts.storageState || undefined,
          recordVideo: recording ? { dir: opts.outDir, size: viewport } : undefined,
        });
        context.setDefaultTimeout(opts.actionTimeout || 15000);
        if (recording) {
          await context.exposeFunction('__vitrineCaption', getCaption);
          await context.addInitScript(overlay, { cursor: opts.cursor !== false });
        }
        const startedAt = Date.now();
        const page = await context.newPage();
        result.playwright = candidate.from;
        result.browser = extra.channel || 'bundled chromium';
        return { browser, context, page, startedAt };
      } catch (error) {
        if (browser) await browser.close().catch(() => {});
        const line = String((error && error.message) || error).split('\n')[0];
        errors.push(`${candidate.from} (${extra.channel || 'bundled chromium'}): ${line}`);
        if (/storageState|ENOENT.*\.json/i.test(line)) throw error;
      }
    }
  }
  throw new Error(
    'No usable browser. Run `vitrine setup-browser` once to give Vitrine its own.\n  ' +
    errors.join('\n  '));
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
  let caption = '';
  const opened = await openPage(candidates, recording, viewport, () => caption);
  const { browser, page, startedAt } = opened;
  let context = opened.context;
  let failure;
  try {
    const elapsed = () => (Date.now() - startedAt) / 1000;
    result.pageErrors = [];
    page.on('pageerror', (error) => result.pageErrors.push(String(error.message || error).slice(0, 300)));
    const hideOverlay = (hidden) =>
      page.evaluate((h) => window.__vitrineHide && window.__vitrineHide(h), hidden).catch(() => {});

    let shotCount = 0;
    const takeShot = async (title, options = {}) => {
      const file = path.join(opts.outDir, `shot-${++shotCount}.png`);
      await hideOverlay(true);
      try {
        if (options.selector) {
          await page.locator(options.selector).first().screenshot({ path: file });
        } else {
          await page.screenshot({ path: file, fullPage: !!options.fullPage, clip: options.clip || undefined });
        }
      } finally {
        await hideOverlay(false);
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
      caption = label || '';
      result.chapters.push({ t: Number(elapsed().toFixed(2)), label: caption });
      await page.evaluate((l) => window.__vitrineSetCaption && window.__vitrineSetCaption(l), caption)
        .catch(() => {});
      await page.waitForTimeout(recording ? (opts.stepHold ?? 900) : 0);
    };
    const pause = (ms) => page.waitForTimeout(ms);

    try {
      if (opts.url) {
        await page.goto(opts.url, { waitUntil: 'load', timeout: opts.navTimeout || 45000 });
        // let a client-rendered page fetch its data; capped, since some apps never go quiet
        await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
        result.lead = Number(Math.max(0, elapsed() - 0.3).toFixed(2));
      }
      if (opts.script) {
        const mod = await import(pathToFileURL(opts.script).href);
        const run = mod.default || mod.run;
        if (typeof run !== 'function') {
          throw new Error(`${opts.script} must export a default async function ({ page, step, shot, pause })`);
        }
        await run({ page, context, browser, step, shot: takeShot, pause });
      } else if (recording) {
        await page.waitForTimeout((opts.seconds || 3) * 1000);
      }
      if (opts.wait) await page.waitForTimeout(opts.wait);
      if (opts.mode === 'shot') {
        await takeShot(opts.title, { selector: opts.selector, fullPage: opts.full, clip: opts.clip });
      }
      if (recording && opts.cropSelector) {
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
    await browser.close().catch(() => {});
  }
  if (failure) throw failure;
  result.ok = true;
}

const timer = setTimeout(() => {
  result.error = `timed out after ${opts.timeout || 180}s`;
  fs.writeFileSync(path.join(opts.outDir, 'result.json'), JSON.stringify(result));
  process.exit(3);
}, (opts.timeout || 180) * 1000);

main()
  .catch((error) => {
    result.error = String((error && error.stack) || error);
  })
  .finally(() => {
    clearTimeout(timer);
    fs.writeFileSync(path.join(opts.outDir, 'result.json'), JSON.stringify(result));
    process.exit(result.ok ? 0 : 1);
  });
