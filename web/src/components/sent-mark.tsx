// The quiet mark on the owner's own message of where they wrote it from (docs/sent-from.md): a
// small drawing with its words on hover and for screen readers, beside the message's time.
import { onPhone } from '@shared/sent-from';
import type { SentFrom } from '@shared/types';
import {
  AppWindow,
  Globe,
  Laptop,
  type LucideIcon,
  Monitor,
  Smartphone,
  SquareTerminal,
  Tablet,
} from 'lucide-react';
import { sentFromWords } from '@/lib/sent-words';

function drawing(from: SentFrom): LucideIcon {
  if (onPhone(from)) return Smartphone;
  if (from.form === 'tablet') return Tablet;
  if (from.kind === 'desktop') return AppWindow;
  if (from.kind === 'browser') return Globe;
  if (from.kind === 'terminal') return SquareTerminal;
  return from.kind === 'here' ? Monitor : Laptop;
}

export function SentMark({ from, time }: { from: SentFrom; time: string | null }) {
  const Drawing = drawing(from);
  const words = sentFromWords(from, time);
  return (
    <span
      role="img"
      aria-label={words}
      title={words}
      data-sent-from={from.kind}
      className="grid size-4 shrink-0 place-items-center text-muted-foreground"
    >
      <Drawing aria-hidden="true" className="size-3.5" />
    </span>
  );
}
