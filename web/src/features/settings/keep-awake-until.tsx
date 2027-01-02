// When Keep this Mac awake ends: no end, in some hours, or at a time of the clock, which is the next
// time it is that late. What is kept is the moment (src/shared/keep-awake.ts), so a choice made today
// does not come back tomorrow.
import { nextClock, untilText } from '@shared/keep-awake';
import { useState } from 'react';
import { Input } from '@/components/ui/input';
import { useNow } from '@/hooks/use-now';
import { KEEP_MAC_AWAKE } from '@/lib/glossary-settings';
import { UNTIL_HOURS, untilChoice, untilWords } from '@/lib/keep-awake';
import { ChoiceSelect } from './controls';

const W = KEEP_MAC_AWAKE.until;

export function KeepAwakeUntil({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  /** The setting's text; empty: no end. */
  value: string;
  onChange: (value: string) => void;
}) {
  const now = useNow();
  const [asking, setAsking] = useState(false);
  if (asking) {
    const take = (text: string) => {
      const at = nextClock(text, Date.now());
      if (at !== null) onChange(untilText(at));
      setAsking(false);
    };
    return (
      <Input
        id={id}
        type="time"
        aria-label={W.timeLabel}
        defaultValue="08:00"
        autoFocus
        className="h-8 w-32"
        onBlur={(event) => take(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') take(event.currentTarget.value);
          if (event.key === 'Escape') {
            event.stopPropagation();
            setAsking(false);
          }
        }}
      />
    );
  }
  const set = untilChoice(value);
  return (
    <ChoiceSelect
      id={id}
      label={label}
      value={set}
      options={[
        { value: 'none', label: W.none },
        ...(set === 'set' ? [{ value: 'set', label: untilWords(value, now) }] : []),
        ...UNTIL_HOURS.map((h) => ({ value: String(h), label: W.hours(h) })),
        { value: 'time', label: W.time },
      ]}
      onChange={(next) => {
        if (next === 'none') onChange('');
        else if (next === 'time') setAsking(true);
        else if (next !== 'set') onChange(untilText(Date.now() + Number(next) * 3_600_000));
      }}
    />
  );
}
