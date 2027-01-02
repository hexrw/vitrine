// Settings: the heavy slot. "Coordinate heavy commands" on or off, whether Claude Code's settings
// hold its hook, how many heavy commands run at once (automatic or a number), and what counts as
// heavy: each kind on or off, its patterns shown and edited in place, or put back to the defaults.
import type { SlotConfigPatch, SlotKindSetting } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { toast } from 'sonner';
import { slotConfigQuery, usePatchSlotConfig } from '@/api/slot';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { toastFailure } from '@/features/errors/toast-failure';
import { onlyOnMac } from '@/features/remote/caller';
import { OnMac } from '@/features/remote/on-mac';
import { SlotCountSelect } from '@/features/terminal/slot-count';
import { SLOT } from '@/lib/glossary-terminal';
import { matchesText } from '@/lib/settings-page';
import { countReason, patternLines, patternProblem } from '@/lib/slot';
import { cn } from '@/lib/utils';
import { Group, Row } from './settings-group';

/** The words of each of the section's rows, and what people call it, for the Settings search. */
export const SLOT_WORDS: readonly string[] = [
  `${SLOT.settingsTitle} ${SLOT.settingsAbout}`,
  `${SLOT.coordinate} ${SLOT.coordinateHint} ${SLOT.searchNames}`,
  `${SLOT.countSetting} ${SLOT.countRisk}`,
  ...Object.values(SLOT.kinds),
  `${SLOT.patterns} ${SLOT.override}`,
];

/** `query`: the Settings page's search; the rows it finds are marked. */
export function SlotSection({ anchor, query = '' }: { anchor?: string; query?: string }) {
  const found = (...words: string[]) => query !== '' && matchesText(words.join(' '), query);
  const config = useQuery(slotConfigQuery).data;
  // Its configuration changes only on the Mac: a paired device reads it.
  const why = onlyOnMac();
  const patch = usePatchSlotConfig();
  const id = useId();
  const countId = useId();
  const save = (change: SlotConfigPatch, done: string) =>
    patch.mutate(change, {
      onSuccess: () => toast.success(done, { id: 'settings-saved' }),
      onError: (error) =>
        toastFailure('Could not save the setting', error, { id: 'settings-saved' }),
    });

  return (
    <Group title={SLOT.settingsTitle} description={SLOT.settingsAbout} anchor={anchor}>
      {!config ? (
        <div className="p-5">
          <Skeleton className="h-5 w-48" />
        </div>
      ) : (
        <>
          {why && (
            <p className="px-3 py-2">
              <OnMac>{null}</OnMac>
            </p>
          )}
          <Row
            title={SLOT.coordinate}
            htmlFor={id}
            match={found(SLOT.coordinate, SLOT.coordinateHint, SLOT.searchNames)}
            query={query}
            description={
              <>
                {SLOT.coordinateHint}{' '}
                <span
                  data-slot-hook={config.hooks.installed ? 'installed' : 'missing'}
                  className={cn(
                    'block',
                    config.enabled !== config.hooks.installed && 'font-medium text-waiting-ink',
                  )}
                >
                  {config.enabled
                    ? config.hooks.installed
                      ? SLOT.hookInstalled
                      : SLOT.hookMissing
                    : config.hooks.installed
                      ? SLOT.hookLeft
                      : null}
                </span>
              </>
            }
          >
            <Switch
              id={id}
              checked={config.enabled}
              disabled={why !== null}
              onCheckedChange={(enabled) =>
                save({ enabled }, `${SLOT.coordinate}: ${enabled ? 'on' : 'off'}`)
              }
            />
          </Row>
          <Row
            title={SLOT.countSetting}
            htmlFor={countId}
            match={found(SLOT.countSetting, SLOT.countRisk, countReason(config.count))}
            query={query}
            description={`${countReason(config.count)} ${SLOT.countRisk}`}
          >
            <SlotCountSelect id={countId} count={config.count} />
          </Row>
          {config.kinds.map((kind) => (
            <KindRow
              key={kind.id}
              kind={kind}
              save={save}
              match={found(SLOT.kinds[kind.id])}
              query={query}
            />
          ))}
          <p className="px-3 py-2 text-muted-foreground text-xs">{SLOT.override}</p>
        </>
      )}
    </Group>
  );
}

/** One kind of heavy command: on or off, and its patterns (shown on demand, edited in place). */
function KindRow({
  kind,
  save,
  match,
  query,
}: {
  kind: SlotKindSetting;
  save: (change: SlotConfigPatch, done: string) => void;
  match: boolean;
  query: string;
}) {
  const id = useId();
  const title = SLOT.kinds[kind.id];
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(kind.patterns.join('\n'));
  const lines = patternLines(text);
  const problems = lines
    .map((line) => [line, patternProblem(line)] as const)
    .filter(([, problem]) => problem !== null);
  const changed = lines.join('\n') !== kind.patterns.join('\n');
  return (
    <Collapsible
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setText(kind.patterns.join('\n'));
      }}
    >
      <Row
        title={title}
        htmlFor={id}
        match={match}
        query={query}
        description={
          <>
            {SLOT.kindCount(kind.patterns.length)}, {kind.edited ? SLOT.edited : SLOT.defaults}.{' '}
            <CollapsibleTrigger asChild>
              <Button variant="link" size="sm" className="h-auto p-0 text-xs pointer-coarse:h-11">
                {SLOT.editPatterns}
              </Button>
            </CollapsibleTrigger>
          </>
        }
      >
        <Switch
          id={id}
          checked={kind.on}
          disabled={onlyOnMac() !== null}
          onCheckedChange={(on) =>
            save({ kinds: { [kind.id]: { on } } }, `${title}: ${on ? 'on' : 'off'}`)
          }
        />
      </Row>
      <CollapsibleContent className="px-3 pb-3">
        <Label htmlFor={`${id}-patterns`} className="font-medium text-sm">
          {SLOT.patterns}
        </Label>
        <p className="mt-0.5 text-muted-foreground text-xs">
          {SLOT.patternsHint}
          {kind.id === 'tests' && ` ${SLOT.repositoryTests}`}
        </p>
        <Textarea
          id={`${id}-patterns`}
          value={text}
          spellCheck={false}
          aria-invalid={problems.length > 0}
          onChange={(event) => setText(event.target.value)}
          className="mt-2 max-h-72 font-mono text-xs"
        />
        {problems.map(([line, problem]) => (
          <p key={line} className="mt-1 text-destructive text-xs">
            {line}: {problem}
          </p>
        ))}
        <OnMac>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={!changed || problems.length > 0 || lines.length === 0}
              className="pointer-coarse:h-11"
              onClick={() =>
                save({ kinds: { [kind.id]: { patterns: lines } } }, `${title}: ${SLOT.saved}`)
              }
            >
              {SLOT.savePatterns}
            </Button>
            {kind.edited && (
              <Button
                size="sm"
                variant="ghost"
                className="pointer-coarse:h-11"
                onClick={() => {
                  setText(kind.defaults.join('\n'));
                  save({ kinds: { [kind.id]: { patterns: null } } }, `${title}: ${SLOT.defaults}`);
                }}
              >
                {SLOT.resetPatterns}
              </Button>
            )}
          </div>
        </OnMac>
      </CollapsibleContent>
    </Collapsible>
  );
}
