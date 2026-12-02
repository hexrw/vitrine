import type * as React from 'react';
import { cn } from '@/lib/utils';

function Input({ className, type = 'text', ...props }: React.ComponentProps<'input'>) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        'h-8 w-full min-w-0 rounded-md border border-input bg-card px-2.5 text-base text-foreground placeholder:text-muted-foreground hover:border-border-strong disabled:opacity-50 [&::-webkit-search-cancel-button]:cursor-pointer',
        className,
      )}
      {...props}
    />
  );
}

function Textarea({ className, ...props }: React.ComponentProps<'textarea'>) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        'min-h-20 w-full rounded-md border border-input bg-card px-2.5 py-1.5 text-base text-foreground placeholder:text-muted-foreground hover:border-border-strong',
        className,
      )}
      {...props}
    />
  );
}

export { Input, Textarea };
