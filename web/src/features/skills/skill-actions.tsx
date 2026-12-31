// What the owner does with a skill: turn it off and on (a Claude Code setting; a plugin's skill
// turns its whole plugin), copy or move it between Personal and a project, and delete it into
// Vitrine's skills trash. Every change ends in a toast with Undo (on again, moved back, restored);
// a move and a delete are confirmed first, in a dialog that names both paths. The server refuses
// what it will not do and says why; the menu says it before the owner asks.
import type {
  SkillActions,
  SkillPlanResponse,
  SkillResponse,
  SkillSummary,
  SkillSwitch,
  SkillsResponse,
} from '@shared/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, FolderInput, MoreHorizontal, Trash2 } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { toast } from 'sonner';
import {
  deleteSkill,
  moveSkill,
  refreshSkills,
  restoreSkill,
  skillPlanQuery,
  skillTrashQuery,
  switchSkill,
} from '@/api/skills';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { toastFailure } from '@/features/errors/toast-failure';
import { onlyOnMac } from '@/features/remote/caller';
import { undoToastAt } from '@/hooks/use-phone';
import { REFUSAL, SKILLS } from '@/lib/glossary-skills';
import { destinationChoices, returnTrip } from '@/lib/skills-manage';
import { cn } from '@/lib/utils';

const TOUCH_ITEM = 'pointer-coarse:min-h-11';
/** A toast that offers Undo stays long enough to reach for it. */
const UNDO_MS = 10_000;

/** The plugin a skill comes from, by name; null for the others. */
export const pluginOf = (data: SkillsResponse | undefined, skill: SkillSummary): string | null => {
  const source = data?.sources.find((s) => s.key === skill.source);
  return source?.kind === 'plugin' ? (source.name ?? null) : null;
};

/** Turns a skill (or its plugin) off or on, with a toast that says where and offers Undo. */
export function useSkillSwitch(data: SkillsResponse | undefined) {
  const client = useQueryClient();
  return (skill: SkillSummary, on: boolean) => {
    const plugin = skill.switchable === 'plugin' ? pluginOf(data, skill) : null;
    const said = plugin
      ? on
        ? SKILLS.pluginTurnedOn(plugin)
        : SKILLS.pluginTurnedOff(plugin)
      : on
        ? SKILLS.turnedOn(skill.name)
        : SKILLS.turnedOff(skill.name);
    switchSkill(skill.id, { on })
      .then((answer) => {
        void refreshSkills(client);
        toast.success(said, {
          ...undoToastAt(),
          duration: UNDO_MS,
          description: answer.switch ? SKILLS.writtenTo(answer.switch.file) : undefined,
          action: {
            label: SKILLS.undo,
            onClick: () =>
              void switchSkill(skill.id, { value: answer.previous })
                .then(() => refreshSkills(client))
                .catch((error: Error) => toastFailure(SKILLS.switchFailed, error)),
          },
        });
      })
      .catch((error: Error) => toastFailure(SKILLS.switchFailed, error));
  };
}

/** The switch in a skill's bar: on or off, with its word beside it. */
export function SkillSwitchControl({
  skill,
  plugin,
  onSwitch,
}: {
  skill: SkillSummary;
  plugin: string | null;
  onSwitch: (on: boolean) => void;
}) {
  const on = skill.off !== true;
  const id = `skill-switch-${skill.id}`;
  const why = onlyOnMac();
  return (
    <span className="flex shrink-0 items-center gap-1.5" title={why ?? undefined}>
      <label
        htmlFor={id}
        className={cn('text-xs tabular-nums', on ? 'text-foreground' : 'text-muted-foreground')}
      >
        {on ? SKILLS.switchOn : SKILLS.switchOff}
      </label>
      <Switch
        id={id}
        checked={on}
        disabled={!skill.switchable || why !== null}
        aria-label={
          skill.switchable === 'plugin' && plugin
            ? SKILLS.pluginSwitchLabel(plugin)
            : SKILLS.switchLabel(skill.name)
        }
        onCheckedChange={(checked) => onSwitch(checked)}
        className="pointer-coarse:scale-125"
      />
    </span>
  );
}

/** What the facts say of the switch: the file and key, when it takes effect, what holds it. */
export function SwitchFact({ sw, plugin }: { sw: SkillSwitch; plugin: string | null }) {
  return (
    <span className="grid grid-cols-[minmax(0,1fr)] gap-0.5">
      <code className="min-w-0 break-all font-mono text-xs leading-6">{sw.file}</code>
      <span className="text-muted-foreground">
        {SKILLS.switchKey(sw.key, sw.kind === 'plugin' ? 'enabledPlugins' : 'skillOverrides')}
      </span>
      {sw.kind === 'plugin' && plugin && (
        <span className="text-muted-foreground">{SKILLS.switchPlugin(plugin, sw.skills ?? 0)}</span>
      )}
      <span className="text-muted-foreground">
        {sw.kind === 'plugin' ? SKILLS.switchWhenPlugin : SKILLS.switchWhenSkill}
      </span>
      {sw.locked && <span className="font-medium">{SKILLS.switchLocked}</span>}
      {sw.ignored === false && <span className="font-medium">{SKILLS.switchNotIgnored}</span>}
    </span>
  );
}

type Dialog = 'copy' | 'move' | 'delete' | null;

/** The bar's menu: copy to, move to, delete; each item says why when it is not possible. */
export function SkillActionsMenu({
  skill,
  detail,
  data,
  onOpen,
}: {
  skill: SkillSummary;
  detail: SkillResponse | undefined;
  data: SkillsResponse;
  /** Opens a skill by id (where it went), or the list (null). */
  onOpen: (id: string | null) => void;
}) {
  const [dialog, setDialog] = useState<Dialog>(null);
  const actions: SkillActions | null = detail?.actions ?? null;
  const away = onlyOnMac();
  const item = (
    kind: Exclude<Dialog, null>,
    label: string,
    icon: ReactNode,
    refusal: SkillActions['copy'] | undefined,
  ) => {
    const why = away ?? (refusal ? REFUSAL[refusal] : null);
    return (
      <DropdownMenuItem
        className={cn(TOUCH_ITEM, 'items-start')}
        disabled={!actions || refusal !== null || away !== null}
        onSelect={() => setDialog(kind)}
        variant={kind === 'delete' ? 'destructive' : 'default'}
      >
        {icon}
        <span className="grid min-w-0">
          <span>{label}</span>
          {why && <span className="text-muted-foreground text-xs leading-4">{why}</span>}
        </span>
      </DropdownMenuItem>
    );
  };
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={SKILLS.actions(skill.name)}
            className="shrink-0 pointer-coarse:size-11"
          >
            <MoreHorizontal aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72">
          {item('copy', SKILLS.copyTo, <Copy aria-hidden="true" />, actions?.copy)}
          {item('move', SKILLS.moveTo, <FolderInput aria-hidden="true" />, actions?.move)}
          <DropdownMenuSeparator />
          {item('delete', SKILLS.deleteSkill, <Trash2 aria-hidden="true" />, actions?.delete)}
        </DropdownMenuContent>
      </DropdownMenu>
      {(dialog === 'copy' || dialog === 'move') && (
        <SkillMoveDialog
          action={dialog}
          skill={skill}
          data={data}
          onClose={() => setDialog(null)}
          onOpen={onOpen}
        />
      )}
      {dialog === 'delete' && actions && (
        <SkillDeleteDialog
          skill={skill}
          actions={actions}
          onClose={() => setDialog(null)}
          onOpen={onOpen}
        />
      )}
    </>
  );
}

function PathLine({ label, path }: { label: string; path: string }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-0.5 sm:grid-cols-[3rem_minmax(0,1fr)] sm:gap-3">
      <dt className="text-muted-foreground text-sm">{label}</dt>
      <dd className="min-w-0 break-all font-mono text-xs leading-5">{path}</dd>
    </div>
  );
}

/** Where a copy or a move goes: the destination, its checkout, both paths, what else to know. */
export function SkillMoveDialog({
  action,
  skill,
  data,
  onClose,
  onOpen,
}: {
  action: 'copy' | 'move';
  skill: SkillSummary;
  data: SkillsResponse;
  onClose: () => void;
  onOpen: (id: string | null) => void;
}) {
  const client = useQueryClient();
  const choices = destinationChoices(data.destinations ?? [], skill.source);
  const [to, setTo] = useState(choices[0]?.key ?? '');
  const [checkout, setCheckout] = useState(0);
  const chosen = choices.find((c) => c.key === to);
  const plan = useQuery({ ...skillPlanQuery(skill.id, action, to, checkout), enabled: to !== '' });
  const [busy, setBusy] = useState(false);
  const where = chosen?.label ?? to;

  const run = () => {
    setBusy(true);
    moveSkill(skill.id, action, { to, checkout })
      .then((answer) => {
        onClose();
        void refreshSkills(
          client,
          () => onOpen(action === 'move' ? answer.id : skill.id),
          action === 'move' ? [skill.id] : [],
        );
        const back = returnTrip(answer.from, data.destinations ?? []);
        const undo =
          action === 'copy'
            ? () => deleteSkill(answer.id).then(() => refreshSkills(client, undefined, [answer.id]))
            : back
              ? () =>
                  moveSkill(answer.id, 'move', back).then((again) =>
                    refreshSkills(client, () => onOpen(again.id), [answer.id]),
                  )
              : null;
        toast.success(
          action === 'copy' ? SKILLS.copied(skill.name, where) : SKILLS.moved(skill.name, where),
          {
            ...undoToastAt(),
            duration: UNDO_MS,
            description: action === 'copy' ? SKILLS.undoCopyNote : answer.to,
            action: undo
              ? {
                  label: SKILLS.undo,
                  onClick: () =>
                    void undo().catch((error: Error) =>
                      toastFailure(
                        action === 'copy' ? SKILLS.copyFailed : SKILLS.moveFailed,
                        error,
                      ),
                    ),
                }
              : undefined,
          },
        );
      })
      .catch((error: Error) => {
        setBusy(false);
        void plan.refetch();
        toastFailure(action === 'copy' ? SKILLS.copyFailed : SKILLS.moveFailed, error);
      });
  };

  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent className="max-h-[90dvh] overflow-y-auto">
        <AlertDialogHeader>
          <AlertDialogTitle>
            {action === 'copy' ? SKILLS.copyTitle(skill.name) : SKILLS.moveTitle(skill.name)}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {action === 'copy' ? SKILLS.copyAbout : SKILLS.moveAbout}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
          <div className="grid gap-1.5">
            <span id="skill-destination" className="font-semibold text-sm">
              {SKILLS.destination}
            </span>
            <Select
              value={to}
              onValueChange={(value) => {
                setTo(value);
                setCheckout(0);
              }}
            >
              <SelectTrigger
                aria-labelledby="skill-destination"
                className="w-full pointer-coarse:h-11"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {choices.map((c) => (
                  <SelectItem key={c.key} value={c.key} className={TOUCH_ITEM}>
                    {c.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {chosen && chosen.key !== 'personal' && chosen.checkouts.length > 1 && (
            <div className="grid gap-1.5">
              <span id="skill-checkout" className="font-semibold text-sm">
                {SKILLS.checkout}
              </span>
              <Select value={String(checkout)} onValueChange={(v) => setCheckout(Number(v))}>
                <SelectTrigger
                  aria-labelledby="skill-checkout"
                  className="w-full pointer-coarse:h-11"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {chosen.checkouts.map((c) => (
                    <SelectItem key={c.path} value={String(c.index)} className={TOUCH_ITEM}>
                      {c.label}{' '}
                      <span className="text-muted-foreground">
                        ({c.index === 0 ? SKILLS.mainCheckout : SKILLS.worktree})
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <PlanBox plan={plan.data} pending={plan.isPending} action={action} />
          {plan.error && (
            <p role="alert" className="text-destructive text-sm">
              {plan.error.message}
            </p>
          )}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel className="pointer-coarse:h-11">{SKILLS.cancel}</AlertDialogCancel>
          <AlertDialogAction
            className="pointer-coarse:h-11"
            disabled={busy || !plan.data || plan.data.refusal !== null}
            onClick={(event) => {
              event.preventDefault();
              run();
            }}
          >
            {action === 'copy' ? SKILLS.copyAction : SKILLS.moveAction}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function PlanBox({
  plan,
  pending,
  action,
}: {
  plan: SkillPlanResponse | undefined;
  pending: boolean;
  action: 'copy' | 'move';
}) {
  if (pending || !plan) {
    return (
      <div role="status" aria-label={SKILLS.planning} className="grid gap-2">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    );
  }
  return (
    <div data-skill-plan="" className="grid grid-cols-[minmax(0,1fr)] gap-2 rounded-md bg-fill p-3">
      <dl className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
        <PathLine label={SKILLS.fromPath} path={plan.from} />
        {plan.to && <PathLine label={SKILLS.toPath} path={plan.to} />}
      </dl>
      {plan.refusal ? (
        <p role="alert" className="font-semibold text-sm">
          {SKILLS.refused}: {REFUSAL[plan.refusal]}
        </p>
      ) : (
        <ul className="grid list-disc gap-1 pl-4 text-muted-foreground text-sm">
          {plan.link && (
            <li>{action === 'copy' ? SKILLS.linkCopy(plan.link) : SKILLS.linkMove(plan.link)}</li>
          )}
          {plan.repositories.map((repo) => (
            <li key={repo} className="break-all">
              {SKILLS.uncommitted(repo)}
            </li>
          ))}
          {action === 'move' && plan.copies.length > 0 && (
            <li className="break-all">
              {SKILLS.copiesStay} {plan.copies.join(', ')}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

/** Confirms a delete: where the folder goes, how long it is kept, a link's folder staying. */
export function SkillDeleteDialog({
  skill,
  actions,
  onClose,
  onOpen,
}: {
  skill: SkillSummary;
  actions: SkillActions;
  onClose: () => void;
  onOpen: (id: string | null) => void;
}) {
  const client = useQueryClient();
  const trash = useQuery(skillTrashQuery);
  const days = trash.data?.days ?? 30;
  const [busy, setBusy] = useState(false);
  const run = () => {
    setBusy(true);
    deleteSkill(skill.id)
      .then(({ entry }) => {
        onClose();
        void refreshSkills(client, () => onOpen(null), [skill.id]);
        toast.success(SKILLS.deleted(skill.name), {
          ...undoToastAt(),
          duration: UNDO_MS,
          action: {
            label: SKILLS.undo,
            onClick: () =>
              void restoreSkill(entry.id)
                .then((back) => refreshSkills(client, () => onOpen(back.id)))
                .catch((error: Error) => toastFailure(SKILLS.restoreFailed, error)),
          },
        });
      })
      .catch((error: Error) => {
        setBusy(false);
        toastFailure(SKILLS.deleteFailed, error);
      });
  };
  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{SKILLS.deleteTitle(skill.name)}</AlertDialogTitle>
          <AlertDialogDescription className="break-all">
            {SKILLS.deleteBody(skill.path, days)}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {(actions.link || actions.repository) && (
          <ul className="grid list-disc gap-1 pl-4 text-muted-foreground text-sm">
            {actions.link && <li className="break-all">{SKILLS.deleteLink(actions.link)}</li>}
            {actions.repository && (
              <li className="break-all">{SKILLS.deleteUncommitted(actions.repository)}</li>
            )}
          </ul>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel className="pointer-coarse:h-11">{SKILLS.cancel}</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            className="pointer-coarse:h-11"
            disabled={busy}
            onClick={(event) => {
              event.preventDefault();
              run();
            }}
          >
            {SKILLS.deleteAction}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
