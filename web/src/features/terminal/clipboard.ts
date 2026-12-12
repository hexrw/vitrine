// Puts text on the clipboard from a key or a click. The browser's own copy command comes first:
// it runs within the gesture in every browser, its copy event carries the text, and nothing asks
// for a permission. When the browser does not fire that event (Safari with nothing selected), the
// asynchronous Clipboard API takes over, still within the gesture. A text still being read (a
// reply asked for just now) goes through a ClipboardItem that waits for it.

import { toast } from 'sonner';
import { ROW_MENU } from '@/lib/glossary-menus';

let pending: string | null = null;
let listening = false;

function onCopy(event: ClipboardEvent) {
  if (pending === null || !event.clipboardData) return;
  event.clipboardData.setData('text/plain', pending);
  event.preventDefault();
  // Before the terminal's own copy handler, which would put the selection there instead.
  event.stopImmediatePropagation();
  pending = null;
}

/** Whether `text` reached the clipboard. */
export async function putOnClipboard(text: string | Promise<string>): Promise<boolean> {
  if (typeof text !== 'string') return putLater(text);
  if (!listening) {
    document.addEventListener('copy', onCopy, true);
    listening = true;
  }
  pending = text;
  let done = false;
  try {
    done = document.execCommand('copy') && pending === null;
  } catch {
    done = false;
  }
  pending = null;
  if (done) return true;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * A text that never comes (it rejects: no reply yet) is false, as a refusal is, and is not left
 * unhandled: the browser may refuse the write before it reads the item's text. Settles once the
 * text has too, so the caller can tell the two apart.
 */
async function putLater(text: Promise<string>): Promise<boolean> {
  const settled = text.then(
    () => true,
    () => false,
  );
  let done = false;
  try {
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      const blob = text.then((t) => new Blob([t], { type: 'text/plain' }));
      blob.catch(() => {});
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })]);
      done = true;
    } else {
      await navigator.clipboard.writeText(await text);
      done = true;
    }
  } catch {
    done = false;
  }
  return (await settled) && done;
}

/** Puts text on the clipboard from a menu and says so, or shows it to copy by hand when refused. */
export function copyText(text: string, what: string): void {
  void putOnClipboard(text).then((ok) =>
    ok
      ? toast.success(ROW_MENU.copied(what))
      : toast.error(ROW_MENU.refused, { description: text }),
  );
}
