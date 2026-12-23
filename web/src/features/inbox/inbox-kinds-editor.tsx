// Settings, Inbox: a switch for each kind of notification, on while it comes in. What it stores is
// the kinds muted (inboxMuted), so a kind a later build adds comes in until it is muted.
import { INBOX_KINDS } from '@shared/inbox-kinds';
import { useId } from 'react';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';

function KindRow({
  label,
  description,
  on,
  onChange,
}: {
  label: string;
  description: string;
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  const id = useId();
  return (
    <li className="flex items-center justify-between gap-4 py-2">
      <div className="min-w-0">
        <Label htmlFor={id} className="font-medium">
          {label}
        </Label>
        <p className="text-muted-foreground text-xs">{description}</p>
      </div>
      <Switch id={id} checked={on} onCheckedChange={onChange} />
    </li>
  );
}

export function InboxKindsEditor({
  muted,
  onChange,
}: {
  muted: readonly string[];
  /** The kinds muted now, and the one that changed. */
  onChange: (muted: string[], kind: string, on: boolean) => void;
}) {
  return (
    <ul className="grid w-full divide-y">
      {INBOX_KINDS.filter((k) => !k.ownerOnly).map((k) => (
        <KindRow
          key={k.kind}
          label={k.label}
          description={k.description}
          on={!muted.includes(k.kind)}
          onChange={(on) =>
            onChange(on ? muted.filter((m) => m !== k.kind) : [...muted, k.kind], k.kind, on)
          }
        />
      ))}
    </ul>
  );
}
