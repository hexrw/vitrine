// "Start only if this command says so" in the routine's form (docs/scheduling.md, "A check first"):
// the command line, and once there is one what its exits mean, how long it may take, and Try it now,
// which runs it alone and says its exit, its time and what it printed.
import { useMutation } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { tryCheck } from '@/api/routines';
import { CodeBlock } from '@/components/code-block';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { toastFailure } from '@/features/errors/toast-failure';
import { ROUTINE_DIALOG as D } from '@/lib/glossary-routines';
import {
  checkExitWords,
  checkFormProblem,
  type FormField,
  formCheck,
  type RoutineForm,
  triedWords,
} from '@/lib/routines';
import { LimitField } from './limit-field';

export function CheckField({
  f,
  set,
  id,
  invalid,
  hint,
  onProblem,
}: {
  f: RoutineForm;
  set: (patch: Partial<RoutineForm>) => void;
  id: (field: string) => string;
  invalid: (field: FormField) => { 'aria-invalid'?: true; 'aria-describedby'?: string };
  hint: (field: FormField) => ReactNode;
  /** Try it now found something wrong in this field. */
  onProblem: (field: FormField) => void;
}) {
  const tried = useMutation({
    mutationFn: tryCheck,
    onError: (error) => toastFailure(D.tryFailed, error),
  });
  // What was tried is said only of the check as it stands: a change of it takes the answer away.
  const change = (patch: Partial<RoutineForm>) => {
    tried.reset();
    set(patch);
  };
  const check = formCheck(f);
  const run = () => {
    const problem = checkFormProblem(f);
    if (problem) return onProblem(problem.field);
    if (!f.cwd.trim()) return onProblem('cwd');
    if (check) tried.mutate({ check, cwd: f.cwd.trim() });
  };
  return (
    <fieldset data-routine-check="" className="grid min-w-0 gap-1.5">
      <Label htmlFor={id('check')}>{D.check}</Label>
      <Textarea
        id={id('check')}
        rows={1}
        autoComplete="off"
        spellCheck={false}
        className="min-h-9 font-mono"
        placeholder={D.checkPlaceholder}
        value={f.check}
        onChange={(e) => change({ check: e.target.value })}
        {...invalid('check')}
      />
      <p className="text-muted-foreground text-xs">{check ? checkExitWords(f) : D.checkAbout}</p>
      {hint('check')}
      {check && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <LimitField
              id={id('checkSeconds')}
              label={D.checkSeconds}
              value={f.checkSeconds}
              onChange={(checkSeconds) => change({ checkSeconds })}
              invalid={invalid('checkSeconds')}
              placeholder="30"
            />
            <LimitField
              id={id('checkNothing')}
              label={D.checkNothing}
              value={f.checkNothing}
              onChange={(checkNothing) => change({ checkNothing })}
              invalid={invalid('checkNothing')}
              placeholder={D.checkNothingPlaceholder}
            />
          </div>
          {hint('checkSeconds')}
          {hint('checkNothing')}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={tried.isPending}
              onClick={run}
              className="pointer-coarse:h-11"
            >
              {tried.isPending ? D.trying : D.tryCheck}
            </Button>
            <span className="text-muted-foreground text-xs">{D.tryAbout}</span>
          </div>
          <div aria-live="polite" data-routine-tried="" className="grid min-w-0 gap-1.5">
            {tried.data && (
              <>
                <p className="text-sm [overflow-wrap:anywhere]">{triedWords(tried.data)}</p>
                {tried.data.output ? (
                  <CodeBlock
                    code={tried.data.output}
                    language={null}
                    label={D.triedOutput}
                    copies={D.copiesTried}
                    scrollClassName="max-h-40"
                  />
                ) : (
                  <p className="text-muted-foreground text-xs">{D.noOutput}</p>
                )}
              </>
            )}
          </div>
        </>
      )}
    </fieldset>
  );
}
