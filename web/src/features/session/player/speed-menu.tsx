import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { SPEEDS, speedLabel } from '@/lib/playback';

/**
 * The speed button and its menu. The menu stays inside the player (not in a
 * portal), so it shows in full screen too; arrows move, Enter chooses, Escape closes.
 */
export function SpeedMenu({ rate, onChange }: { rate: number; onChange: (rate: number) => void }) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (menuRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  const close = () => {
    setOpen(false);
    buttonRef.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // The player's own keys stay quiet while the menu is open.
    event.stopPropagation();
    const items = [
      ...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? []),
    ];
    const focused = document.activeElement;
    const at = focused instanceof HTMLElement ? items.indexOf(focused) : -1;
    const focus = (index: number) => items[(index + items.length) % items.length]?.focus();
    switch (event.key) {
      case 'Escape':
        event.preventDefault();
        close();
        break;
      case 'ArrowRight':
      case 'ArrowDown':
        event.preventDefault();
        focus(at + 1);
        break;
      case 'ArrowLeft':
      case 'ArrowUp':
        event.preventDefault();
        focus(at - 1);
        break;
      case 'Home':
        event.preventDefault();
        focus(0);
        break;
      case 'End':
        event.preventDefault();
        focus(items.length - 1);
        break;
      case 'Tab':
        setOpen(false);
        break;
      default:
        break;
    }
  };

  return (
    <div className="relative">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            ref={buttonRef}
            variant="ghost"
            size="sm"
            aria-haspopup="menu"
            aria-expanded={open}
            aria-controls={open ? id : undefined}
            aria-label={`Speed, ${speedLabel(rate)}`}
            aria-keyshortcuts="Shift+Comma Shift+Period"
            onClick={() => setOpen((on) => !on)}
            className="min-w-11 px-2 font-semibold text-xs tabular-nums aria-expanded:bg-accent"
          >
            {speedLabel(rate)}
          </Button>
        </TooltipTrigger>
        <TooltipContent>Speed (&lt; and &gt;)</TooltipContent>
      </Tooltip>
      {open && (
        <div
          ref={menuRef}
          id={id}
          role="menu"
          aria-label="Playback speed"
          onKeyDown={onKeyDown}
          className="glass-media absolute right-0 bottom-full z-20 mb-2 grid w-44 origin-bottom-right animate-in fade-in-0 zoom-in-95 grid-cols-3 gap-0.5 rounded-2xl p-1"
        >
          {SPEEDS.map((speed) => (
            <Button
              key={speed}
              variant="ghost"
              size="sm"
              role="menuitemradio"
              aria-checked={speed === rate}
              tabIndex={-1}
              onClick={() => {
                onChange(speed);
                close();
              }}
              className="px-0 font-normal text-xs tabular-nums aria-checked:bg-white aria-checked:font-semibold aria-checked:text-black"
            >
              {speedLabel(speed)}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
