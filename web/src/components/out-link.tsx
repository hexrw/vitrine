// A link a session wrote, as this page's reader can use it (lib/files.ts, linkFor): a page of this
// Vitrine opens on the address the reader came by, and a dev server's `localhost` address, which
// only the Mac can open, is text on a paired device and says so.
import type { ReactNode } from 'react';
import { isPairedDevice, linkHere } from '@/features/remote/caller';
import { REMOTE } from '@/lib/glossary-remote';
import { cn } from '@/lib/utils';

export function OutLink({
  url,
  children,
  icon,
  title,
  className,
  linkClassName,
}: {
  url: string;
  children: ReactNode;
  /** Drawn after a link that opens, not after text. */
  icon?: ReactNode;
  title?: string;
  className?: string;
  /** Only while it opens: the link's colour and underline. */
  linkClassName?: string;
}) {
  const link = linkHere(url);
  if (!link?.href) {
    return (
      <span title={title} className={className}>
        {children}
        {link && <span className="shrink-0 text-muted-foreground"> ({REMOTE.onTheMac})</span>}
      </span>
    );
  }
  return (
    <a
      href={link.href}
      {...(link.own && isPairedDevice() ? {} : { target: '_blank', rel: 'noopener noreferrer' })}
      title={title}
      className={cn(className, linkClassName) || undefined}
    >
      {children}
      {icon}
    </a>
  );
}
