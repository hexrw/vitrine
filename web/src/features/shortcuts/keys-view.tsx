import { Fragment } from 'react';
import { keyLabel } from '@/lib/shortcuts';

const SPOKEN: Record<string, string> = {
  ArrowUp: 'Up arrow',
  ArrowDown: 'Down arrow',
  ArrowLeft: 'Left arrow',
  ArrowRight: 'Right arrow',
  Backspace: 'Backspace',
  Mod: 'Command',
  Shift: 'Shift',
};

function Kbd({ name, mac }: { name: string; mac: boolean }) {
  const spoken = name === 'Mod' && !mac ? 'Control' : SPOKEN[name];
  return (
    // shadcn's Kbd, on the theme's tokens (swap for components/ui/kbd once it is added).
    <kbd
      data-slot="kbd"
      aria-label={spoken}
      className="pointer-events-none inline-flex h-5 min-w-5 select-none items-center justify-center rounded-[0.3125rem] bg-muted px-1 font-medium font-sans text-muted-foreground text-xs"
    >
      {keyLabel(name, mac)}
    </kbd>
  );
}

/** One shortcut's keys: alternatives with "or", sequences with "then", chords side by side. */
export function Keys({ keys, mac }: { keys: readonly string[]; mac: boolean }) {
  const soft = 'text-muted-foreground text-xs';
  return keys.map((alternative, i) => (
    <span key={alternative} className="inline-flex items-center gap-1">
      {i > 0 && <span className={soft}>or</span>}
      {alternative.split(' ').map((step, j) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a sequence may repeat a key ("g g"); its steps never move
        <Fragment key={`${step}-${j}`}>
          {j > 0 && <span className={soft}>then</span>}
          {step.length > 1 && step.includes('+') ? (
            step.split('+').map((name) => <Kbd key={name} name={name} mac={mac} />)
          ) : (
            <Kbd name={step} mac={mac} />
          )}
        </Fragment>
      ))}
    </span>
  ));
}

/** Whether to show ⌘ rather than Ctrl. */
export const onMac = () => /Mac|iPhone|iPad/.test(navigator.userAgent);
