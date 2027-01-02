// The switch between the simple view and Advanced mode in the bar of the Sessions page with none open,
// where a narrow window starts: there the rail that has the switch is a drawer, out of sight
// (docs/web.md, "Simple mode and Advanced mode"). Nothing in a wide window, whose rail shows it, and
// nothing on a phone, which is always simple.
import { ToggleLeft, ToggleRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { useSidebar } from '@/components/ui/sidebar';
import { useMode } from '@/hooks/use-mode';
import { modePlaces } from '@/lib/column';
import { ADVANCED_MODE, MODE } from '@/lib/glossary-mode';

export function BarMode(): ReactNode {
  const { phone, mode, turn } = useMode();
  const { isMobile } = useSidebar();
  if (!modePlaces({ phone, narrow: isMobile, fits: true }).bar) return null;
  const on = mode === 'advanced';
  const Icon = on ? ToggleRight : ToggleLeft;
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-label={ADVANCED_MODE}
      aria-pressed={on}
      title={on ? MODE.footOn : MODE.footOff}
      data-mode-bar=""
      className="h-7 gap-1.5 px-2 font-normal text-glass-ink-soft aria-pressed:bg-fill aria-pressed:text-glass-ink pointer-coarse:h-11 aria-pressed:[&_circle]:fill-current"
      onClick={() => turn(!on)}
    >
      <Icon aria-hidden="true" />
      {MODE.word}
    </Button>
  );
}
