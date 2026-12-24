import { type ReactNode, useId } from 'react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { isPairedDevice } from '@/features/remote/caller';
import { useMode } from '@/hooks/use-mode';
import { MODE } from '@/lib/glossary-mode';
import { matchesText } from '@/lib/settings-page';
import { Row } from '../settings/settings-group';

const FOLLOW = 'follow';
const CHOICES = [
  { value: FOLLOW, label: MODE.ownFollow },
  { value: 'simple', label: MODE.ownSimple },
  { value: 'advanced', label: MODE.ownAdvanced },
] as const;

/** The words the Settings search finds this row by. */
export const OWN_MODE_WORDS = `${MODE.ownLabel} ${MODE.ownAbout} ${MODE.phone}`;

/**
 * Settings' Mode group, under the install's Advanced mode switch: a choice kept in this browser
 * alone (lib/modes.ts), which the column's foot and the palette also set. A phone says it is
 * always simple. A paired device follows no install: simple until Advanced mode is chosen here.
 */
export function OwnModeRow({ query }: { query: string }): ReactNode {
  const id = useId();
  const { own, phone, keepHere } = useMode();
  const paired = isPairedDevice();
  const why = paired ? MODE.device : MODE.phone;
  return (
    <Row
      title={MODE.ownLabel}
      description={phone ? `${MODE.ownAbout} ${why}` : MODE.ownAbout}
      htmlFor={id}
      match={query !== '' && matchesText(OWN_MODE_WORDS, query)}
      query={query}
    >
      <Select
        value={own ?? (paired ? 'simple' : FOLLOW)}
        onValueChange={(value) =>
          keepHere(value === 'simple' || value === 'advanced' ? value : null)
        }
      >
        <SelectTrigger id={id} className="w-56">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {CHOICES.filter((c) => !paired || c.value !== FOLLOW).map((c) => (
            <SelectItem key={c.value} value={c.value}>
              {c.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Row>
  );
}
