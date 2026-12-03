import { Fragment } from 'react';
import { keyLabel } from '@/lib/shortcuts';

const SPOKEN: Record<string, string> = {
  ArrowUp: 'Up arrow',
  ArrowDown: 'Down arrow',
  ArrowLeft: 'Left arrow',
  ArrowRight: 'Right arrow',
  Backspace: 'Backspace',
  Mod: 'Command',
};

function Kbd({ name, mac }: { name: string; mac: boolean }) {
  const spoken = name === 'Mod' && !mac ? 'Control' : SPOKEN[name];
  return (
    <kbd
      aria-label={spoken}
      className="inline-grid h-6 min-w-6 place-items-center rounded-md bg-glass-ink/10 px-1.5 font-sans font-medium text-[12px] text-glass-ink shadow-[inset_0_-1px_0_rgb(0_0_0/0.08)]"
    >
      {keyLabel(name, mac)}
    </kbd>
  );
}

/** One shortcut's keys: alternatives with "or", sequences with "then", chords side by side. */
export function Keys({ keys, mac }: { keys: readonly string[]; mac: boolean }) {
  const soft = 'text-glass-ink-soft text-xs';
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
