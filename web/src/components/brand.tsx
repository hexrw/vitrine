import { useEffect } from 'react';
import { faviconSvg, MARK } from '@/lib/app';
import { cn } from '@/lib/utils';

/**
 * Vitrine's mark: a V cut through a rounded square from its top edge (`MARK`),
 * the square in the accent and the V in the colour that sits on it.
 */
export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox={MARK.viewBox} aria-hidden="true" className={cn('size-5 shrink-0', className)}>
      <path d={MARK.tile} className="fill-primary" />
      <path d={MARK.v} className="fill-primary-foreground" />
    </svg>
  );
}

/** The mark beside the name: the lockup in the sidebar's head. */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <Mark className="size-6" />
      <span className="font-semibold text-[1.0625rem] leading-none tracking-[-0.022em]">
        Vitrine
      </span>
    </span>
  );
}

/** Draws how many sessions wait on the owner onto the window's icon. */
export function useFaviconBadge(waiting: number): void {
  useEffect(() => {
    let link = document.querySelector<HTMLLinkElement>('link[rel="icon"][data-badge]');
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      link.type = 'image/svg+xml';
      link.dataset.badge = '';
      document.head.append(link);
    }
    // Added last, it wins over the static icons while it is there.
    link.href =
      waiting > 0
        ? `data:image/svg+xml,${encodeURIComponent(faviconSvg(waiting))}`
        : '/favicon.svg';
  }, [waiting]);
}
