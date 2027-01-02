// The helper's proposal to add, change or remove a project section (docs/project-sections.md):
// what changes, the instructions whole (they reach every session of the project), and Apply,
// which sends the change to the project's sections endpoints as the project page does. Nothing
// changes before the owner presses it.
import type { HelperCard } from '@shared/types';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { addSection, changeSection, removeSection } from '@/api/sections';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { CardFrame } from '@/features/conversation/card-frame';
import { useReadOnly } from '@/features/conversation/read-only';
import { toastFailure } from '@/features/errors/toast-failure';
import { OnMac } from '@/features/remote/on-mac';
import { HELPER_TEXT } from '@/lib/glossary-helper';

type SectionProposal = Extract<HelperCard, { kind: 'project-section' }>;

export function SectionCard({ card, go }: { card: SectionProposal; go: (path: string) => void }) {
  const queryClient = useQueryClient();
  const words = HELPER_TEXT.sectionCard;
  const apply = useMutation({
    mutationFn: () => {
      if (card.action === 'add') {
        return addSection(card.project, {
          title: card.input?.title ?? '',
          instructions: card.input?.instructions ?? '',
          ...card.input,
        });
      }
      if (!card.section) throw new Error('no section');
      return card.action === 'remove'
        ? removeSection(card.project, card.section)
        : changeSection(card.project, card.section, card.input ?? {});
    },
    onSuccess: (next) => queryClient.setQueryData(['project-sections', card.project], next),
    onError: (error) => toastFailure(words.failed, error),
  });
  const readOnly = useReadOnly();
  const name = card.current ?? card.input?.title ?? '';
  return (
    <CardFrame
      tone={apply.isSuccess ? 'plain' : 'waiting'}
      title={words.title[card.action](name, card.projectName)}
      data-section-card=""
    >
      <dl className="grid gap-1.5 text-xs">
        {card.lines.map((line) => (
          <div key={line.label} className="grid gap-0.5">
            <dt className="text-muted-foreground">{words.label[line.label] ?? line.label}</dt>
            <dd
              className={
                line.label === 'Instructions'
                  ? 'max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-(--code-bg) px-2 py-1.5'
                  : 'whitespace-pre-wrap break-words'
              }
            >
              {line.text}
            </dd>
          </div>
        ))}
      </dl>
      {card.action !== 'remove' && card.lines.some((l) => l.label === 'Instructions') && (
        <p className="text-muted-foreground text-xs">{words.reach}</p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {!readOnly && (
          <OnMac>
            <Button
              size="sm"
              variant={card.action === 'remove' ? 'destructive' : 'default'}
              disabled={apply.isPending || apply.isSuccess}
              onClick={() => apply.mutate()}
            >
              {apply.isPending && <Spinner className="size-3.5" />}
              {words.button[card.action]}
            </Button>
          </OnMac>
        )}
        {apply.isSuccess ? (
          <Button
            variant="link"
            size="sm"
            className="px-0"
            onClick={() => go(`/p/${encodeURIComponent(card.project)}#sections`)}
          >
            {words.open}
          </Button>
        ) : (
          <span className="text-muted-foreground text-xs">
            {apply.isError ? HELPER_TEXT.card.failed : words.nothingYet}
          </span>
        )}
      </div>
    </CardFrame>
  );
}
