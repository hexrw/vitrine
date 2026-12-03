import { useEffect } from 'react';
import { faviconSvg, MARK } from '@/lib/app';
import { cn } from '@/lib/utils';

/**
 * Vitrine's mark: a glass display case seen from the front, an arched case on
 * its plinth with one exhibit inside and a glint across the glass. One colour
 * (currentColor), or the app's blue with `tone="blue"`.
 */
export function Mark({ className, tone = 'mono' }: { className?: string; tone?: 'mono' | 'blue' }) {
  return (
    <svg
      viewBox={MARK.viewBox}
      aria-hidden="true"
      className={cn('size-5 shrink-0', tone === 'blue' && 'text-primary', className)}
    >
      <g transform={MARK.fit}>
        <path
          d={MARK.case}
          fill="none"
          stroke="currentColor"
          strokeWidth={MARK.caseWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path d={MARK.plinth} fill="currentColor" />
        <path
          d={MARK.exhibit}
          fill="currentColor"
          stroke="currentColor"
          strokeWidth={1}
          strokeLinejoin="round"
        />
        <path
          d={MARK.glint}
          fill="none"
          stroke="currentColor"
          strokeWidth={MARK.glintWidth}
          strokeLinecap="round"
        />
      </g>
    </svg>
  );
}

/** The mark beside the name: the lockup in the sidebar's head. */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <Mark tone="blue" className="size-6" />
      <span className="font-semibold text-[17px] leading-none tracking-[-0.022em]">Vitrine</span>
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
