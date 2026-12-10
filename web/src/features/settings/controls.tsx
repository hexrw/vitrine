// The Settings page's controls, each on a stock shadcn component: a segmented choice, a select,
// a number and a text field that save when left or on Enter (a value the setting does not take is
// kept as typed and said to be wrong under the field, never silently put back).
import type { NumberSettingDefinition, TextSettingDefinition } from '@shared/types';
import { type ReactNode, useEffect, useState } from 'react';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { SETTINGS } from '@/lib/glossary-settings';
import { cn } from '@/lib/utils';

const SEGMENTED = 'segmented grid auto-cols-fr grid-flow-col';

export interface Choice<T extends string> {
  value: T;
  label: string;
  /** Shown before the label, or instead of it when `iconOnly`. */
  icon?: ReactNode;
  /** The label is the item's name only (the icon says it on screen). */
  iconOnly?: boolean;
  /** On a phone the icon alone shows; the label stays its name. */
  iconOnPhone?: boolean;
}

/** A choice of a few, as a segmented control (a radio group). */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string;
  value: T;
  options: readonly Choice<T>[];
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <ToggleGroup
      type="single"
      aria-label={label}
      variant="default"
      size="sm"
      spacing={0.5}
      value={value}
      onValueChange={(next) => {
        const option = options.find((o) => o.value === next);
        if (option) onChange(option.value);
      }}
      className={cn(SEGMENTED, className)}
    >
      {options.map((o) => (
        <ToggleGroupItem
          key={o.value}
          value={o.value}
          aria-label={o.iconOnly ? o.label : undefined}
          title={o.iconOnly ? o.label : undefined}
          className="h-7.5 px-3"
        >
          {o.icon}
          {!o.iconOnly &&
            (o.iconOnPhone ? <span className="max-sm:sr-only">{o.label}</span> : o.label)}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

/** A choice of many, as a select. */
export function ChoiceSelect<T extends string>({
  id,
  label,
  value,
  options,
  onChange,
}: {
  id?: string;
  label: string;
  value: T;
  options: readonly Choice<T>[];
  onChange: (value: T) => void;
}) {
  return (
    <Select
      value={value}
      onValueChange={(next) => {
        const option = options.find((o) => o.value === next);
        if (option) onChange(option.value);
      }}
    >
      <SelectTrigger id={id} size="sm" aria-label={label} className="min-w-44 bg-card">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.icon}
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** The number as a field shows it: as many decimals as the step has. */
const shown = (value: number, step: number) => {
  const decimals = (String(step).split('.')[1] ?? '').length;
  return decimals ? value.toFixed(decimals) : String(value);
};

/** What a number setting takes, in words, for the note under a wrong value. */
function takes(def: NumberSettingDefinition): string {
  const kind = Number.isInteger(def.step) ? 'a whole number' : 'a number';
  const step = def.step === 1 ? '' : ` in steps of ${def.step}`;
  return `${kind} from ${def.min.toLocaleString('en-US')} to ${def.max.toLocaleString('en-US')}${step}`;
}

/** A number setting, with its unit after it; saved when left or on Enter. */
export function NumberField({
  id,
  def,
  value,
  onSave,
  disabled,
  label,
}: {
  id: string;
  def: NumberSettingDefinition;
  value: number;
  onSave: (value: number) => void;
  disabled?: boolean;
  /** The field's name when no label element names it. */
  label?: string;
}) {
  const [text, setText] = useState(shown(value, def.step));
  const [checked, setChecked] = useState(false);
  useEffect(() => {
    setText(shown(value, def.step));
    setChecked(false);
  }, [value, def.step]);
  const number = Number(text);
  const whole = Number.isInteger(def.step);
  const valid =
    text.trim() !== '' &&
    Number.isFinite(number) &&
    (!whole || Number.isInteger(number)) &&
    number >= def.min &&
    number <= def.max;
  const wrong = checked && !valid && !disabled;
  const errorId = `${id}-error`;
  const save = () => {
    setChecked(true);
    if (!valid) return;
    const rounded = Number((Math.round(number / def.step) * def.step).toFixed(6));
    if (rounded !== value) onSave(rounded);
    else setText(shown(value, def.step));
  };
  return (
    <div className="grid justify-items-end gap-1">
      <div className="flex items-center gap-2">
        <Input
          id={id}
          type="number"
          inputMode={whole ? 'numeric' : 'decimal'}
          min={def.min}
          max={def.max}
          step={def.step}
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
        {def.unit && <span className="text-muted-foreground">{def.unit}</span>}
      </div>
      {wrong && (
        <p id={errorId} role="alert" className="max-w-64 text-right text-destructive text-xs">
          {SETTINGS.notValid(takes(def))}
        </p>
      )}
    </div>
  );
}

/** A text setting; saved when left or on Enter, refused as the server would refuse it. */
export function TextField({
  id,
  def,
  value,
  onSave,
  disabled,
  placeholder,
}: {
  id: string;
  def: TextSettingDefinition;
  value: string;
  onSave: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
}) {
  const [text, setText] = useState(value);
  const [checked, setChecked] = useState(false);
  useEffect(() => {
    setText(value);
    setChecked(false);
  }, [value]);
  const trimmed = text.trim();
  const valid =
    trimmed.length <= def.maxLength && (trimmed === '' || new RegExp(def.pattern).test(trimmed));
  const wrong = checked && !valid && !disabled;
  const errorId = `${id}-error`;
  const save = () => {
    setChecked(true);
    if (valid && trimmed !== value) onSave(trimmed);
  };
  return (
    <div className="grid justify-items-end gap-1">
      <Input
        id={id}
        value={text}
        disabled={disabled}
        placeholder={placeholder}
        maxLength={def.maxLength + 16}
        spellCheck={false}
        autoComplete="off"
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
        className="h-8 w-56 max-w-full"
      />
      {wrong && (
        <p id={errorId} role="alert" className="max-w-64 text-right text-destructive text-xs">
          {SETTINGS.notValid(def.hint)}
        </p>
      )}
    </div>
  );
}
