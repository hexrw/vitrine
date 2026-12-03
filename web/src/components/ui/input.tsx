import type * as React from 'react';
import { cn } from '@/lib/utils';

// shadcn/ui (new-york), no shadow at rest.
const field =
  'w-full min-w-0 rounded-xl border border-input bg-card text-base outline-none transition-[color,box-shadow] selection:bg-primary selection:text-primary-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive md:text-sm dark:bg-input/30';

function Input({ className, type = 'text', ...props }: React.ComponentProps<'input'>) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        field,
        'h-9 px-3 py-1 [&::-webkit-search-cancel-button]:cursor-pointer',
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
      className={cn(field, 'field-sizing-content min-h-16 px-3 py-2', className)}
      {...props}
    />
  );
}

export { Input, Textarea };
