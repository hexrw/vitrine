// Settings, Inbox: for each kind of notification one choice of three: counted as unread, quiet
// (kept, arriving read) or off (not kept). What it stores is two lists, the kinds muted
// (inboxMuted) and those kept quiet (inboxQuiet), so a kind a later build adds counts until the
// owner says otherwise.
import { INBOX_KINDS } from '@shared/inbox-kinds';
import { Segmented } from '@/features/settings/controls';
import { INBOX_KIND_CHOICE } from '@/lib/glossary-inbox';
import { chooseKind, KIND_CHOICES, type KindChoice, type KindLists, kindChoice } from '@/lib/inbox';

const OPTIONS = KIND_CHOICES.map((value) => ({ value, label: INBOX_KIND_CHOICE.words[value] }));

export function InboxKindsEditor({
  lists,
  onChange,
}: {
  lists: KindLists;
  /** Both lists as they are to be, the kind that changed and what was chosen for it. */
  onChange: (lists: KindLists, kind: string, choice: KindChoice) => void;
}) {
  return (
    <ul className="grid w-full divide-y">
      {INBOX_KINDS.filter((k) => !k.ownerOnly).map((k) => (
        <li
          key={k.kind}
          data-inbox-kind={k.kind}
          className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 py-2"
        >
          <div className="min-w-0 flex-[1_1_16rem]">
            <p>{k.label}</p>
            <p className="text-muted-foreground text-xs">{k.description}</p>
          </div>
          <Segmented
            label={k.label}
            value={kindChoice(k.kind, lists)}
            options={OPTIONS}
            onChange={(choice) => onChange(chooseKind(k.kind, choice, lists), k.kind, choice)}
          />
        </li>
      ))}
    </ul>
  );
}
