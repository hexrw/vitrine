// A small box for a number of the routine's form: a limit, a time, an exit.
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export function LimitField({
  id,
  label,
  value,
  onChange,
  invalid,
  placeholder,
  inputMode = 'decimal',
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  invalid: { 'aria-invalid'?: true; 'aria-describedby'?: string };
  placeholder?: string;
  inputMode?: 'decimal' | 'text';
}) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      <Input
        id={id}
        inputMode={inputMode}
        autoComplete="off"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        {...invalid}
      />
    </div>
  );
}
