// One skill beside the list: its name and how it is started; its description first and large,
// since that is what makes Claude pick it; its hints; where it lives (the real folder of a link,
// the git repository, the project's other checkouts, Vitrine's own mark); its fields as facts;
// who used it, each session linking to its page; its instructions as Markdown; its files; and
// the file as written. The bar holds its switch (a plugin's skill: its plugin's) and the menu of
// what can be done with it: copy, move, delete (skill-actions.tsx).
import type {
  SkillField,
  SkillProblem,
  SkillResponse,
  SkillSource,
  SkillSummary,
  SkillsResponse,
} from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChevronDown, ChevronLeft, Lightbulb, PowerOff } from 'lucide-react';
import { lazy, type ReactNode, Suspense, useState } from 'react';
import { skillQuery } from '@/api/skills';
import { Mark } from '@/components/brand';
import { CopyButton } from '@/components/copy-button';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Skeleton } from '@/components/ui/skeleton';
import { loadMarkdown } from '@/lazy';
import { ago, bytes, stamp } from '@/lib/format';
import {
  FIELD_LABEL,
  fieldText,
  HINT,
  SKILLS,
  SOURCE_ABOUT,
  SOURCE_KIND,
} from '@/lib/glossary-skills';
import { displayTitle } from '@/lib/names';
import { sourceLabel } from '@/lib/skills-list';
import { switchState } from '@/lib/skills-manage';
import { cn } from '@/lib/utils';
import {
  pluginOf,
  SkillActionsMenu,
  SkillSwitchControl,
  SwitchFact,
  useSkillSwitch,
} from './skill-actions';
import { SkillFiles } from './skill-files';

const Markdown = lazy(loadMarkdown);

/** Fields shown in their own place, not again among the rest. */
const SHOWN_APART = new Set(['name', 'description', 'when_to_use']);

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = `skill-${title.toLowerCase().replace(/[^a-z]+/g, '-')}`;
  return (
    <section aria-labelledby={id} className="grid grid-cols-[minmax(0,1fr)] gap-2.5">
      <h3 id={id} className="type-section">
        {title}
      </h3>
      {children}
    </section>
  );
}

/** A path, wrapping anywhere, with a button that copies it. */
function PathValue({ path }: { path: string }) {
  return (
    <span className="flex min-w-0 items-start gap-1">
      <code className="min-w-0 break-all font-mono text-[0.78125rem] leading-6">{path}</code>
      <CopyButton
        text={path}
        what="the path"
        label={SKILLS.copyPath}
        className="-my-0.5 shrink-0"
      />
    </span>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-0.5 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-4">
      <dt className="text-muted-foreground text-sm leading-6">{label}</dt>
      <dd className="min-w-0 text-sm leading-6">{children}</dd>
    </div>
  );
}

function HintLine({
  problem,
  skill,
  data,
  now,
}: {
  problem: SkillProblem;
  skill: SkillSummary;
  data: SkillsResponse;
  now: number;
}): ReactNode {
  switch (problem.kind) {
    case 'noDescription':
      return HINT.noDescription;
    case 'badFrontmatter':
      return HINT.badFrontmatter(problem.message ?? null);
    case 'nameMismatch':
      return HINT.nameMismatch(skill.name, problem.path ?? '');
    case 'longDescription':
      return HINT.longDescription(problem.chars ?? 0, data.descriptionLimit);
    case 'missingFile':
      return HINT.missingFile(problem.path ?? '');
    case 'brokenLink':
      return HINT.brokenLink(problem.path ?? '');
    case 'unused':
      return HINT.unused(problem.lastAt ? ago(problem.lastAt, now) : null);
    case 'duplicate': {
      const others = (problem.others ?? []).flatMap((id) => {
        const other = data.skills.find((s) => s.id === id);
        return other ? [other] : [];
      });
      const named = others
        .map((o) => {
          const source = data.sources.find((s) => s.key === o.source);
          return `${o.name} (${source ? sourceLabel(source) : o.source})`;
        })
        .join(', ');
      const words =
        problem.wins === true
          ? HINT.duplicateWins(named)
          : problem.wins === false
            ? HINT.duplicateLoses(named)
            : HINT.duplicateUnknown(named);
      return (
        <>
          {words}{' '}
          {others.map((o, i) => (
            <span key={o.id}>
              {i > 0 && ', '}
              <Link to="/skills/{-$id}" params={{ id: o.id }}>
                {SKILLS.openOther(o.name)}
              </Link>
            </span>
          ))}
        </>
      );
    }
  }
}

function FieldValue({ field }: { field: SkillField }) {
  const value = field.value;
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return (
      <pre className="overflow-x-auto rounded-lg bg-muted px-3 py-2 font-mono text-[0.78125rem]">
        {fieldText(value)}
      </pre>
    );
  }
  if (Array.isArray(value) && value.every((v) => typeof v === 'string')) {
    return (
      <span className="flex flex-wrap gap-1">
        {value.map((v) => (
          <code key={v} className="rounded-md bg-fill px-1.5 font-mono text-[0.78125rem]">
            {v}
          </code>
        ))}
      </span>
    );
  }
  return <span className="break-words">{fieldText(value)}</span>;
}

function Facts({
  skill,
  source,
  detail,
  now,
}: {
  skill: SkillSummary;
  source: SkillSource;
  detail: SkillResponse | undefined;
  now: number;
}) {
  const plugin = source.plugin;
  return (
    <dl className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <Fact label={SKILLS.source}>
        <span className="font-medium">{sourceLabel(source)}</span>
        {source.kind !== 'personal' && source.kind !== 'managed' && (
          <span className="text-muted-foreground"> ({SOURCE_KIND[source.kind]})</span>
        )}
        <span className="block text-muted-foreground">{SOURCE_ABOUT[source.kind]}</span>
      </Fact>
      {plugin && (
        <Fact label={SKILLS.plugin}>
          <code className="font-mono text-[0.78125rem]">{plugin.id}</code>,{' '}
          {SKILLS.pluginVersion(plugin.version)}
          {plugin.installs.length > 1 && `, ${SKILLS.installs(plugin.installs.length)}`}
          {plugin.enabled !== true && (
            <span className="block font-medium">
              {plugin.enabled === false ? SKILLS.pluginOff : SKILLS.pluginUnset}
            </span>
          )}
        </Fact>
      )}
      <Fact label={SKILLS.formatLabel}>{SKILLS.format[skill.format]}</Fact>
      <Fact label={skill.format === 'skill' ? SKILLS.folder : SKILLS.file}>
        <PathValue path={skill.path} />
      </Fact>
      {skill.target && (
        <Fact label={SKILLS.livesIn}>
          <PathValue path={skill.target} />
          <span className="block text-muted-foreground">{SKILLS.linkNote}</span>
        </Fact>
      )}
      {detail && (
        <Fact label={SKILLS.repository}>
          {detail.repository ? <PathValue path={detail.repository} /> : SKILLS.noRepository}
        </Fact>
      )}
      {detail && detail.copies.length > 0 && (
        <Fact label={SKILLS.copies}>
          <span className="block text-muted-foreground">{SKILLS.copiesNote}</span>
          {detail.copies.map((c) => (
            <PathValue key={c} path={c} />
          ))}
        </Fact>
      )}
      {skill.changedAt && (
        <Fact label={SKILLS.changed}>
          <time dateTime={new Date(skill.changedAt).toISOString()}>
            {stamp(skill.changedAt, now)}
          </time>
        </Fact>
      )}
      <Fact label={SKILLS.size}>{bytes(skill.bytes)}</Fact>
      <Fact label={SKILLS.claudeStarts}>
        {skill.model ? SKILLS.fieldYes : SKILLS.claudeStartsNo}
      </Fact>
      <Fact label={SKILLS.inMenu}>{skill.user ? SKILLS.fieldYes : SKILLS.inMenuNo}</Fact>
      <Fact label={SKILLS.listingChars}>{SKILLS.listingCharsValue(skill.listingChars)}</Fact>
      <Fact label={SKILLS.switchFact}>
        {detail?.switch ? (
          <SwitchFact sw={detail.switch} plugin={source.kind === 'plugin' ? source.name : null} />
        ) : (
          <span className="text-muted-foreground">
            {source.kind === 'managed'
              ? SKILLS.switchNone.managed
              : source.kind === 'synced'
                ? SKILLS.switchNone.synced
                : SKILLS.switchNone.other}
          </span>
        )}
      </Fact>
      {detail?.fields
        .filter((f) => !SHOWN_APART.has(f.key))
        .map((f) => (
          <Fact key={f.key} label={FIELD_LABEL[f.key] ?? f.key}>
            <FieldValue field={f} />
            {!f.known && (
              <span className="block text-muted-foreground text-xs">{SKILLS.fieldUnknown}</span>
            )}
          </Fact>
        ))}
    </dl>
  );
}

function Usage({
  skill,
  detail,
  now,
}: {
  skill: SkillSummary;
  detail?: SkillResponse;
  now: number;
}) {
  if (skill.uses === 0) return <p className="text-muted-foreground text-sm">{SKILLS.usageNone}</p>;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <p className="text-sm">
        {SKILLS.usageLine(skill.uses, skill.sessions)}
        {skill.lastUsedAt && (
          <span className="text-muted-foreground">
            , {SKILLS.lastUsedInline(ago(skill.lastUsedAt, now))}
          </span>
        )}
      </p>
      {detail && detail.usedBy.length > 0 && (
        <ul aria-label={SKILLS.usedBy} className="grid grid-cols-[minmax(0,1fr)]">
          {detail.usedBy.map((u) => {
            const title = displayTitle({
              id: u.sessionId,
              name: u.name,
              cwd: u.cwd,
              ticket: u.ticket,
            });
            return (
              <li key={u.sessionId}>
                <Link
                  to="/s/$id"
                  params={{ id: u.sessionId }}
                  className="flex min-w-0 items-baseline gap-2 rounded-lg px-2 py-1 text-sm no-underline hover:bg-fill/60 pointer-coarse:py-2.5"
                >
                  <span className="min-w-0 flex-1 truncate">
                    {title.ticket && <span className="mr-1 font-semibold">{title.ticket}</span>}
                    {title.name}
                  </span>
                  <span className="hidden shrink-0 text-muted-foreground text-xs sm:inline">
                    {u.via.map((v) => SKILLS.via[v]).join(', ')}
                  </span>
                  <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
                    {SKILLS.usedTimes(u.uses)}
                    {u.lastAt ? `, ${ago(u.lastAt, now)}` : ''}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function SkillDetail({
  summary,
  data,
  now,
  onBack,
  onOpen,
}: {
  summary: SkillSummary;
  data: SkillsResponse;
  now: number;
  onBack: () => void;
  /** Opens a skill by id (where a move or a restore put it), or the list (null). */
  onOpen: (id: string | null) => void;
}) {
  const detail = useQuery(skillQuery(summary.id));
  const skill = detail.data?.skill ?? summary;
  const source = detail.data?.source ??
    data.sources.find((s) => s.key === skill.source) ?? {
      key: skill.source,
      kind: 'personal' as const,
      name: null,
      path: '',
    };
  const prefix = skill.invocation.endsWith(skill.name)
    ? skill.invocation.slice(0, skill.invocation.length - skill.name.length)
    : '';
  const [rawOpen, setRawOpen] = useState(false);
  const turn = useSkillSwitch(data);
  // The list's summary changes with a switch at once; the detail follows when read again.
  const live = {
    ...skill,
    off: summary.off,
    override: summary.override,
    switchable: summary.switchable,
  };
  const state = switchState(live, detail.data?.switch);
  const plugin = pluginOf(data, live);

  return (
    <>
      <div
        data-skill-bar=""
        className="flex h-12 shrink-0 items-center gap-2 border-b px-2 sm:px-3"
      >
        <Button
          variant="ghost"
          size="icon-sm"
          className="in-data-[list-detail=beside]:hidden pointer-coarse:size-11"
          aria-label={SKILLS.back}
          onClick={onBack}
        >
          <ChevronLeft aria-hidden="true" />
        </Button>
        <p className="min-w-0 flex-1 truncate pl-1 font-medium">
          {prefix && <span className="font-normal text-muted-foreground">{prefix}</span>}
          {skill.name}
        </p>
        <span className="shrink-0 truncate text-muted-foreground text-xs max-sm:hidden">
          {sourceLabel(source)}
        </span>
        <SkillSwitchControl skill={live} plugin={plugin} onSwitch={(on) => turn(live, on)} />
        <SkillActionsMenu skill={live} detail={detail.data} data={data} onOpen={onOpen} />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        <article className="grid grid-cols-[minmax(0,1fr)] max-w-[80ch] gap-8 px-4 py-5 sm:px-6">
          <header className="grid grid-cols-[minmax(0,1fr)] gap-3">
            <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
              <h2 className="break-words font-semibold text-[1.375rem] leading-tight tracking-[-0.015em]">
                {skill.name}
              </h2>
              <p className="text-muted-foreground text-sm">
                {SKILLS.invokedAs}{' '}
                <code className="rounded-md bg-fill px-1.5 font-mono text-[0.78125rem] text-foreground">
                  /{skill.invocation}
                </code>
              </p>
            </div>
            {state !== 'on' && (
              <p
                data-skill-state={state}
                className="flex items-start gap-2 rounded-xl bg-fill px-3 py-2 text-sm"
              >
                <PowerOff
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                />
                <span>{SKILLS.state[state]}</span>
              </p>
            )}
            {skill.vitrine && (
              <p className="flex items-start gap-2 rounded-xl bg-tint px-3 py-2 text-sm text-tint-ink">
                <Mark className="mt-0.5 size-4" />
                <span>
                  <span className="font-semibold">{SKILLS.vitrine}.</span> {SKILLS.vitrineNote}
                </span>
              </p>
            )}
            {/* What makes Claude pick it: first, and set to be read. */}
            <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
              <h3 className="sr-only">{SKILLS.description}</h3>
              {skill.description ? (
                <p className="whitespace-pre-line break-words text-[1.0625rem] leading-relaxed">
                  {skill.description}
                </p>
              ) : (
                <>
                  <p className="text-muted-foreground text-sm">{SKILLS.fallbackNote}</p>
                  {skill.fallback && (
                    <p className="break-words text-[1.0625rem] leading-relaxed">{skill.fallback}</p>
                  )}
                </>
              )}
              {skill.whenToUse && (
                <p className="break-words text-[0.9375rem] leading-relaxed">
                  <span className="font-medium">{SKILLS.whenToUse}:</span> {skill.whenToUse}
                </p>
              )}
            </div>
          </header>

          {skill.problems.length > 0 && (
            <Section title={SKILLS.hintsTitle}>
              <ul className="grid grid-cols-[minmax(0,1fr)] gap-2">
                {skill.problems.map((p) => (
                  <li
                    key={`${p.kind} ${p.path ?? ''} ${p.others?.join(' ') ?? ''}`}
                    data-hint={p.kind}
                    className="flex items-start gap-2.5 rounded-xl bg-fill/70 px-3 py-2 text-sm"
                  >
                    <Lightbulb
                      aria-hidden="true"
                      className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                    />
                    <span className="min-w-0 break-words">
                      <HintLine problem={p} skill={skill} data={data} now={now} />
                    </span>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          <Section title={SKILLS.usage}>
            <Usage skill={skill} detail={detail.data} now={now} />
          </Section>

          <Section title={SKILLS.fields}>
            <Facts skill={skill} source={source} detail={detail.data} now={now} />
          </Section>

          <Section title={SKILLS.instructions}>
            {detail.data ? (
              detail.data.body.trim() ? (
                <Suspense fallback={<Skeleton className="h-32 w-full" />}>
                  <Markdown text={detail.data.body} className="max-w-none" />
                </Suspense>
              ) : (
                <p className="text-muted-foreground text-sm">{SKILLS.noInstructions}</p>
              )
            ) : detail.error ? (
              <p role="alert" className="text-muted-foreground text-sm">
                {detail.error.message}
              </p>
            ) : (
              <Skeleton className="h-32 w-full" />
            )}
          </Section>

          {detail.data && detail.data.files.length > 0 && (
            <Section title={SKILLS.files}>
              <SkillFiles id={skill.id} files={detail.data.files} cut={detail.data.filesCut} />
            </Section>
          )}

          {detail.data && (
            <Collapsible open={rawOpen} onOpenChange={setRawOpen}>
              <CollapsibleTrigger asChild>
                <Button variant="ghost" size="sm" className="-ml-2 gap-1.5 pointer-coarse:h-11">
                  <ChevronDown
                    aria-hidden="true"
                    className={cn('transition-transform', rawOpen && 'rotate-180')}
                  />
                  {rawOpen ? SKILLS.rawHide : SKILLS.rawShow}
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <div className="mt-2 grid gap-1">
                  <PathValue path={detail.data.file} />
                  <pre className="max-h-[70dvh] overflow-auto rounded-xl bg-muted px-3 py-2.5 font-mono text-[0.78125rem] leading-relaxed">
                    {detail.data.raw}
                  </pre>
                </div>
              </CollapsibleContent>
            </Collapsible>
          )}
        </article>
      </div>
    </>
  );
}
