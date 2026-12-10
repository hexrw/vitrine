// What a plugin brings, as both its page and the install and update dialogs show it: first and
// apart, what runs code in every session (hooks with their events and commands, MCP and language
// servers with what they start or reach, background monitors, executables on the Bash tool's
// PATH); then its skills and commands with their descriptions (an installed one links to its page
// on the Skills page), its agents, and what its skill descriptions add to every session's context.
// Every word of it comes from the marketplace's catalogue or the plugin's files: shown as text.
import type { PluginContents, PluginServerPart } from '@shared/types';
import { Link } from '@tanstack/react-router';
import { TerminalSquare, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { PLUGINS, SKILLS } from '@/lib/glossary-skills';
import { codeParts } from '@/lib/plugins-list';
import { cn } from '@/lib/utils';

function Code({ children }: { children: ReactNode }) {
  return (
    <code className="break-all rounded-md bg-card px-1.5 font-mono text-[0.78125rem] leading-5">
      {children}
    </code>
  );
}

function PartList({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
      <h4 className="font-medium text-sm">{title}</h4>
      <ul className="grid grid-cols-[minmax(0,1fr)] gap-1.5 text-sm">{children}</ul>
    </div>
  );
}

/** A server's line: its name, then the command and arguments it starts, or the address it reaches. */
function ServerLine({ server }: { server: PluginServerPart }) {
  const run = server.url ?? [server.command, ...server.args].filter(Boolean).join(' ');
  return (
    <li className="grid grid-cols-[minmax(0,1fr)] gap-0.5">
      <span>
        <span className="font-medium">{server.name}</span>{' '}
        <span className="text-muted-foreground">({server.transport})</span>
      </span>
      {run && (
        <span>
          <Code>{run}</Code>
        </span>
      )}
      {server.description && <span className="text-muted-foreground">{server.description}</span>}
      {server.env.length > 0 && (
        <span className="break-words text-muted-foreground">{PLUGINS.given(server.env)}</span>
      )}
    </li>
  );
}

/**
 * The parts that run code, in a panel of their own; when what the plugin brings is not known
 * (a remote source not yet fetched), the panel says so instead.
 */
export function RunsCode({
  contents,
  headingLevel = 3,
  className,
}: {
  contents: PluginContents | null;
  headingLevel?: 3 | 4;
  className?: string;
}) {
  const Heading = headingLevel === 3 ? 'h3' : 'h4';
  const parts = contents ? codeParts(contents) : null;
  return (
    <section
      aria-label={PLUGINS.runs}
      data-plugin-runs=""
      className={cn(
        'grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl px-3.5 py-3',
        parts === 0 ? 'bg-fill/70' : 'bg-tint text-tint-ink',
        className,
      )}
    >
      <div className="flex items-start gap-2">
        {contents === null ? (
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        ) : (
          <TerminalSquare aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        )}
        <div className="grid min-w-0 gap-0.5">
          <Heading className="font-semibold text-[0.9375rem]">{PLUGINS.runs}</Heading>
          <p className="text-sm">
            {contents === null
              ? PLUGINS.unknownContents
              : parts === 0
                ? PLUGINS.runsNone
                : PLUGINS.runsNote}
          </p>
        </div>
      </div>
      {contents && contents.hooks.length > 0 && (
        <PartList title={PLUGINS.hooks}>
          {contents.hooks.map((h, i) => (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: hooks have no id; the list does not reorder
              key={i}
              className="grid grid-cols-[minmax(0,1fr)] gap-0.5"
            >
              <span className="font-medium">{PLUGINS.hookOn(h.event, h.matcher)}</span>
              {h.run && (
                <span>
                  {h.type !== 'command' && <span className="mr-1">{h.type}</span>}
                  <Code>{h.run}</Code>
                </span>
              )}
            </li>
          ))}
        </PartList>
      )}
      {contents && contents.mcpServers.length > 0 && (
        <PartList title={PLUGINS.mcpServers}>
          {contents.mcpServers.map((s) => (
            <ServerLine key={s.name} server={s} />
          ))}
        </PartList>
      )}
      {contents && contents.lspServers.length > 0 && (
        <PartList title={PLUGINS.lspServers}>
          {contents.lspServers.map((s) => (
            <ServerLine key={s.name} server={s} />
          ))}
        </PartList>
      )}
      {contents && contents.monitors.length > 0 && (
        <PartList title={PLUGINS.monitors}>
          {contents.monitors.map((s) => (
            <ServerLine key={s.name} server={s} />
          ))}
        </PartList>
      )}
      {contents && contents.executables.length > 0 && (
        <PartList title={PLUGINS.executables}>
          <li className="flex flex-wrap gap-1">
            {contents.executables.map((name) => (
              <Code key={name}>{name}</Code>
            ))}
          </li>
        </PartList>
      )}
    </section>
  );
}

/** Its skills and commands, its agents, and what their descriptions cost every session. */
export function Brings({
  contents,
  compact = false,
}: {
  contents: PluginContents;
  /** In a dialog: names only, no links. */
  compact?: boolean;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <PartList title={`${PLUGINS.skills} (${contents.skills.length})`}>
        {contents.skills.length === 0 && (
          <li className="text-muted-foreground">{PLUGINS.noSkills}</li>
        )}
        {contents.skills.map((s) => (
          <li key={s.invocation} className="grid grid-cols-[minmax(0,1fr)]">
            <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
              {s.skillId && !compact ? (
                <Link
                  to="/skills/{-$id}"
                  params={{ id: s.skillId }}
                  title={PLUGINS.openSkill(s.invocation)}
                  className="font-medium"
                >
                  <span className="font-normal text-muted-foreground">{contents.name}:</span>
                  {s.name}
                </Link>
              ) : (
                <span className="font-medium">
                  <span className="font-normal text-muted-foreground">{contents.name}:</span>
                  {s.name}
                </span>
              )}
              {s.kind === 'command' && (
                <span className="text-[0.6875rem] text-muted-foreground">{SKILLS.command}</span>
              )}
            </span>
            {!compact && s.description && (
              <span className="break-words text-muted-foreground">{s.description}</span>
            )}
          </li>
        ))}
      </PartList>
      {contents.agents.length > 0 && (
        <PartList title={`${PLUGINS.agents} (${contents.agents.length})`}>
          {contents.agents.map((a) => (
            <li key={a.name} className="grid grid-cols-[minmax(0,1fr)]">
              <span className="font-medium">{a.name}</span>
              {!compact && a.description && (
                <span className="break-words text-muted-foreground">{a.description}</span>
              )}
            </li>
          ))}
        </PartList>
      )}
      <p className="text-sm">
        <span className="font-medium">{PLUGINS.context}:</span>{' '}
        <span className="text-muted-foreground">{PLUGINS.listing(contents.listingChars)}</span>
      </p>
    </div>
  );
}

/** What a failed command printed, as it printed it. */
export function CommandOutput({ message, output }: { message: string; output: string }) {
  return (
    <div role="alert" className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
      <p className="break-words font-medium text-destructive text-sm">{message}</p>
      {output && output.trim() !== message.trim() && (
        <>
          <span className="text-muted-foreground text-xs">{PLUGINS.output}</span>
          <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-muted px-3 py-2 font-mono text-[0.75rem] leading-relaxed">
            {output}
          </pre>
        </>
      )}
    </div>
  );
}
