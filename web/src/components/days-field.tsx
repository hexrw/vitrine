import { useEffect, useState } from 'react';
import { Input } from '@/components/ui/input';

export const MIN_DAYS = 1;
export const MAX_DAYS = 3650;

/**
 * A number of days, saved when the field is left or Enter is pressed. A value the server
 * would refuse (empty, zero, negative, a fraction, past ten years) is kept as typed and said
 * to be wrong under the field, never silently put back.
 */
export function DaysField({
  id,
  value,
  onSave,
  disabled,
  label,
}: {
  id: string;
  value: number;
  onSave: (days: number) => void;
  disabled?: boolean;
  /** The field's name when no label element names it. */
  label?: string;
}) {
  const [text, setText] = useState(String(value));
  const [checked, setChecked] = useState(false);
  useEffect(() => {
    setText(String(value));
    setChecked(false);
  }, [value]);
  const days = Number(text);
  const valid =
    text.trim() !== '' && Number.isInteger(days) && days >= MIN_DAYS && days <= MAX_DAYS;
  const wrong = checked && !valid && !disabled;
  const errorId = `${id}-error`;
  const save = () => {
    setChecked(true);
    if (valid && days !== value) onSave(days);
  };
  return (
    <div className="grid justify-items-end gap-1">
      <div className="flex items-center gap-2">
        <Input
          id={id}
          type="number"
          inputMode="numeric"
          min={MIN_DAYS}
          max={MAX_DAYS}
          value={text}
          disabled={disabled}
          aria-label={label}
          aria-invalid={wrong}
          aria-describedby={wrong ? errorId : undefined}
          onChange={(event) => {
            setText(event.target.value);
            setChecked(false);
          }}
          onBlur={save}
          onKeyDown={(event) => {
            if (event.key === 'Enter') save();
          }}
          className="h-8 w-24 text-right tabular-nums"
        />
        <span className="text-muted-foreground">days</span>
      </div>
      {wrong && (
        <p id={errorId} role="alert" className="max-w-64 text-right text-destructive text-xs">
          Not saved: enter a whole number of days from {MIN_DAYS} to{' '}
          {MAX_DAYS.toLocaleString('en-US')}.
        </p>
      )}
    </div>
  );
}
