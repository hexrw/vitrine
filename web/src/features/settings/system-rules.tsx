// Settings, Desktop app: what sessions may have done on this computer without being asked about
// again, each line with Remove, and the record of all they asked for (docs/desktop.md, "What a
// session may ask for"). Read at this computer only.
import { ruleWords } from '@shared/system-words';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown } from 'lucide-react';
import { toast } from 'sonner';
import { systemRequestsQuery, systemRulesQuery, useRemoveRule } from '@/api/system';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { toastFailure } from '@/features/errors/toast-failure';
import { isPairedDevice } from '@/features/remote/caller';
import { useNow } from '@/hooks/use-now';
import { ago } from '@/lib/format';
import { SYSTEM_RULES } from '@/lib/glossary-system';
import { recordLine } from '@/lib/system-asks';

export function SystemRules() {
  const now = useNow();
  const here = !isPairedDevice();
  const rules = useQuery({ ...systemRulesQuery, enabled: here }).data?.rules;
  const record = useQuery({ ...systemRequestsQuery, enabled: here }).data?.record;
  const remove = useRemoveRule();
  if (!rules) return null;
  return (
    <section
      aria-label={SYSTEM_RULES.title}
      data-system-rules=""
      className="grid gap-3 px-5 py-4 text-sm"
    >
      <div className="grid gap-1">
        <h3 className="font-medium">{SYSTEM_RULES.title}</h3>
        <p className="text-muted-foreground">{SYSTEM_RULES.about}</p>
      </div>
      {rules.length === 0 ? (
        <p className="text-muted-foreground">{SYSTEM_RULES.empty}</p>
      ) : (
        <ul className="divide-y">
          {rules.map((rule) => {
            const words = ruleWords(rule);
            return (
              <li
                key={rule.id}
                data-system-rule={rule.id}
                className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-2.5"
              >
                <div className="grid min-w-0 flex-[1_1_16rem] gap-0.5">
                  <p className="break-words">{words}</p>
                  <p className="break-words text-muted-foreground text-xs">
                    {rule.root && `${SYSTEM_RULES.where(rule.root)}, `}
                    {SYSTEM_RULES.made(ago(rule.createdAt, now))},{' '}
                    {SYSTEM_RULES.used(rule.uses, rule.usedAt ? ago(rule.usedAt, now) : null)}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={SYSTEM_RULES.removeLabel(words)}
                  disabled={remove.isPending}
                  onClick={() =>
                    remove.mutate(rule.id, {
                      onSuccess: () => toast.success(SYSTEM_RULES.removed),
                      onError: (error) => toastFailure(SYSTEM_RULES.failed, error),
                    })
                  }
                >
                  {SYSTEM_RULES.remove}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      <Collapsible>
        <CollapsibleTrigger className="group flex min-h-9 items-center gap-1.5 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
          {SYSTEM_RULES.record}
          <ChevronDown
            aria-hidden="true"
            className="size-4 transition-transform group-data-[state=open]:rotate-180"
          />
        </CollapsibleTrigger>
        <CollapsibleContent>
          {record?.length ? (
            <ul className="divide-y" data-system-record="">
              {record.map((ask) => {
                const line = recordLine(ask);
                return (
                  <li key={ask.id} className="grid gap-0.5 py-2">
                    <p className="break-all">{line.what}</p>
                    <p className="break-words text-muted-foreground text-xs">
                      {ask.session.title}, {ago(ask.createdAt, now)}. {line.stands}. {line.say}
                    </p>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-muted-foreground">{SYSTEM_RULES.noRecord}</p>
          )}
        </CollapsibleContent>
      </Collapsible>
    </section>
  );
}
