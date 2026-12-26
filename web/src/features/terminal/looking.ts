// Whether the person looks at this page (lib/looking.ts), from what they do on it: the pointer
// moved or pressed, a key, the wheel, a touch. Not `scroll`: a terminal and a chat scroll themselves
// as they write. An event a script made is no sign.
import { Looking } from '@/lib/looking';

/**
 * How long after the sign the marks move (ms). A mark draws the page again, and a chat that follows
 * its end goes back to it when drawn (conversation/follow-end.tsx): done inside the wheel's own
 * event, that would undo the scroll the wheel just began.
 */
const AFTER_SIGN_MS = 300;

export const looking = new Looking({
  now: () => Date.now(),
  visible: () => document.visibilityState === 'visible',
  soon: (run) => window.setTimeout(run, AFTER_SIGN_MS),
});

const SIGNS = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'touchmove'] as const;
const options = { capture: true, passive: true };

for (const sign of SIGNS) {
  window.addEventListener(
    sign,
    (event) => {
      if (event.isTrusted) looking.acted();
    },
    options,
  );
}
window.addEventListener(
  'pointermove',
  (event) => {
    if (event.isTrusted) looking.pointerAt(event.screenX, event.screenY);
  },
  options,
);
