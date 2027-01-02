// Takes og.png, the picture a shared link shows, from the built homepage: its name, headline, sentence
// and cases at 1200 by 630. Serve site/dist first, then, with Node:
//
//   node site/pictures/og.mjs http://127.0.0.1:47820/
import { join } from 'node:path';
import { chromium } from 'playwright';

const [url] = process.argv.slice(2);
if (!url) throw new Error('og.mjs ADDRESS_OF_THE_BUILT_SITE');
const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 1200, height: 630 },
  reducedMotion: 'reduce',
  colorScheme: 'light',
});
await page.goto(url, { waitUntil: 'networkidle' });
// A shared link's picture has nothing to press.
await page.addStyleTag({
  content: `.bar nav, .find, .theme, .bar .button, .acts, .waits { display: none !important; }
.home .hero { padding-top: 0 !important; }
.home h1 { font-size: 104px !important; }
.home .case .tab { line-height: 2.375rem !important; }
.say > div { display: block !important; }
.lead { max-width: 44rem; font-size: 26px !important; }
.case .open > * { visibility: hidden; }
.stack { --step: 2.375rem !important; margin-top: 1.25rem !important; }`,
});
await page.waitForTimeout(400);
await page.screenshot({ path: join(import.meta.dirname, 'og.png') });
await browser.close();
