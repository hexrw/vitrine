// A session's type in its page's header: the one switch with two names, Short-living and Long-living
// (docs/long-living.md), each with what it means under it. Long-living asks first what the session is
// for; short-living is at once, with Undo. A paired device can only make one short-living, as its
// menu says too (lib/session-menu.ts).
import { ChevronsUpDown, Infinity as Loop } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { isPairedDevice } from '@/features/remote/caller';
import { ONLY_ON_MAC } from '@/lib/glossary';
import { LONG } from '@/lib/glossary-terminal';
import { type LongTarget, openLong } from './long-store';
import { useBackToNormal } from './use-long-mode';

export function SessionTypeButton({ target, long }: { target: LongTarget; long: boolean }) {
  const makeShort = useBackToNormal();
  const away = isPairedDevice() && !long;
  const type = long ? LONG.name : LONG.short;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          data-session-type={long ? 'long' : 'short'}
          aria-label={LONG.typeIs(type)}
          className="text-muted-foreground"
        >
          {long && <Loop aria-hidden="true" />}
          {type}
          <ChevronsUpDown aria-hidden="true" className="size-3" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuLabel className="text-muted-foreground text-xs">{LONG.type}</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={long ? 'long' : 'short'}
          onValueChange={(next) => {
            if (next === 'long' && !long) openLong(target);
            if (next === 'short' && long) makeShort(target.ref, target.title);
          }}
        >
          <Type value="short" name={LONG.short} about={LONG.shortAbout} />
          <Type
            value="long"
            name={LONG.name}
            about={away ? ONLY_ON_MAC : LONG.longAbout}
            disabled={away}
          />
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Type({
  value,
  name,
  about,
  disabled,
}: {
  value: string;
  name: string;
  about: string;
  disabled?: boolean;
}) {
  return (
    <DropdownMenuRadioItem value={value} disabled={disabled} className="items-start">
      <span className="grid min-w-0">
        <span>{name}</span>
        <span className="text-muted-foreground text-xs leading-4">{about}</span>
      </span>
    </DropdownMenuRadioItem>
  );
}
