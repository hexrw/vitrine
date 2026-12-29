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
import { matchesText } from '@/lib/settings-page';
import { recordLine } from '@/lib/system-asks';

/** What the search finds the section by. */
export const SYSTEM_RULES_WORDS = `${SYSTEM_RULES.title} ${SYSTEM_RULES.about} ${SYSTEM_RULES.record} allow list permission`;

/** `query`: the Settings page's search. */
export function SystemRules({ query = '' }: { query?: string }) {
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
      data-match={(query !== '' && matchesText(SYSTEM_RULES_WORDS, query)) || undefined}
      className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-1 text-sm"
    >
      <div className="max-w-[70ch]">
        <h3 className="font-semibold text-muted-foreground text-xs">{SYSTEM_RULES.title}</h3>
        <p className="text-muted-foreground text-xs">{SYSTEM_RULES.about}</p>
      </div>
      <div className="min-w-0 border-t pt-1">
        {rules.length === 0 ? (
          <p className="py-1 pl-3 text-muted-foreground">{SYSTEM_RULES.empty}</p>
        ) : (
          <ul>
            {rules.map((rule) => {
              const words = ruleWords(rule);
              return (
                <li
                  key={rule.id}
                  data-system-rule={rule.id}
                  className="flex min-h-11 flex-wrap items-center justify-between gap-x-6 gap-y-2 py-1 pr-1 pl-3"
                >
                  <div className="grid min-w-0 flex-[1_1_16rem]">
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
                    className="pointer-coarse:h-11"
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
          <CollapsibleTrigger className="group flex min-h-(--row-h) items-center gap-1.5 rounded-sm pl-3 text-muted-foreground text-xs outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11">
            {SYSTEM_RULES.record}
            <ChevronDown
              aria-hidden="true"
              className="size-3.5 group-data-[state=open]:rotate-180"
            />
          </CollapsibleTrigger>
          <CollapsibleContent>
            {record?.length ? (
              <ul data-system-record="">
                {record.map((ask) => {
                  const line = recordLine(ask);
                  return (
                    <li key={ask.id} className="grid py-1 pr-1 pl-3">
                      <p className="break-all">{line.what}</p>
                      <p className="break-words text-muted-foreground text-xs">
                        {ask.session.title}, {ago(ask.createdAt, now)}. {line.stands}. {line.say}
                      </p>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="py-1 pl-3 text-muted-foreground">{SYSTEM_RULES.noRecord}</p>
            )}
          </CollapsibleContent>
        </Collapsible>
      </div>
    </section>
  );
}
