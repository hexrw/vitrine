import type { AppSettings, Density, Theme } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Monitor, Moon, Sun } from 'lucide-react';
import { type ReactNode, useEffect, useId, useState } from 'react';
import { toast } from 'sonner';
import { usePatchSettings } from '@/api/mutations';
import { projectsQuery, settingsQuery } from '@/api/queries';
import { PageFrame, PageTitle } from '@/components/page-frame';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { type BoardView, defaultViewWord, parseDefaultView } from '@/lib/search';

const SEGMENTED = 'segmented grid auto-cols-fr grid-flow-col';

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string; icon?: typeof Sun }[];
  onChange: (value: T) => void;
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
      className={SEGMENTED}
    >
      {options.map((o) => (
        <ToggleGroupItem key={o.value} value={o.value} className="h-7.5 px-3.5">
          {o.icon && <o.icon aria-hidden="true" />}
          {o.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

/** One setting: what it is and does on the left, its control on the right (stacked on a phone). */
function Row({
  title,
  description,
  htmlFor,
  children,
}: {
  title: string;
  description: ReactNode;
  htmlFor?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3 px-5 py-4">
      <div className="min-w-0 flex-[1_1_18rem]">
        {htmlFor ? (
          <Label htmlFor={htmlFor} className="font-medium text-[15px]">
            {title}
          </Label>
        ) : (
          <p className="font-medium text-[15px]">{title}</p>
        )}
        <p className="mt-0.5 text-muted-foreground text-sm">{description}</p>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="mt-8 first:mt-0">
      <h2 id={id} className="mb-2 px-1 font-semibold text-[15px] tracking-[-0.01em]">
        {title}
      </h2>
      <div className="divide-y overflow-hidden rounded-2xl bg-card border border-black/[0.06] dark:border-white/[0.08]">
        {children}
      </div>
    </section>
  );
}

/** Days a trashed item is kept: saved when the field is left or Enter is pressed. */
function RetentionField({ value, onSave }: { value: number; onSave: (days: number) => void }) {
  const id = useId();
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const days = Number(text);
  const valid = Number.isInteger(days) && days >= 1 && days <= 3650;
  const save = () => {
    if (valid && days !== value) onSave(days);
    else if (!valid) setText(String(value));
  };
  return (
    <Row
      title="Keep trashed items for"
      htmlFor={id}
      description="Removed items and their files are deleted for good after this many days, unless restored."
    >
      <div className="flex items-center gap-2">
        <Input
          id={id}
          type="number"
          inputMode="numeric"
          min={1}
          max={3650}
          value={text}
          aria-invalid={!valid}
          onChange={(event) => setText(event.target.value)}
          onBlur={save}
          onKeyDown={(event) => {
            if (event.key === 'Enter') save();
          }}
          className="h-8 w-24 text-right tabular-nums"
        />
        <span className="text-muted-foreground">days</span>
      </div>
    </Row>
  );
}

export function SettingsPage() {
  useDocumentTitle('Settings');
  const settings = useQuery(settingsQuery).data?.settings;
  const projects = useQuery(projectsQuery).data?.projects;
  const patch = usePatchSettings();

  const save = (change: Partial<AppSettings>, done?: string) =>
    patch.mutate(change, {
      onSuccess: () => {
        if (done) toast.success(done);
      },
      onError: (error) => toast.error('Could not save the setting', { description: error.message }),
    });

  const view = parseDefaultView(settings?.defaultView);
  const setView = (next: Partial<BoardView>) =>
    save({ defaultView: defaultViewWord({ ...view, ...next }) });
  const hidden = new Set(settings?.hiddenProjects ?? []);

  return (
    <PageFrame crumb="Settings" underBoard={false}>
      <PageTitle>Settings</PageTitle>
      <p className="mt-1 text-muted-foreground">Saved for every browser that opens this Vitrine.</p>
      {!settings ? (
        <div role="status" aria-label="Loading the settings" className="mt-6 grid max-w-3xl gap-3">
          <Skeleton className="h-32 rounded-2xl" />
          <Skeleton className="h-40 rounded-2xl" />
        </div>
      ) : (
        <div className="mt-6 max-w-3xl">
          <Group title="Appearance">
            <Row title="Theme" description="Light, dark, or whatever the system uses.">
              <Segmented<Theme>
                label="Theme"
                value={settings.theme}
                onChange={(theme) => save({ theme })}
                options={[
                  { value: 'light', label: 'Light', icon: Sun },
                  { value: 'system', label: 'System', icon: Monitor },
                  { value: 'dark', label: 'Dark', icon: Moon },
                ]}
              />
            </Row>
            <Row
              title="Board density"
              description="Comfortable cards show a picture; compact ones fit twice as many in a column."
            >
              <Segmented<Density>
                label="Board density"
                value={settings.density}
                onChange={(density) => save({ density })}
                options={[
                  { value: 'comfortable', label: 'Comfortable' },
                  { value: 'compact', label: 'Compact' },
                ]}
              />
            </Row>
          </Group>

          <Group title="Board">
            <Row title="Opens as" description="The layout the board shows until you switch it.">
              <Segmented
                label="Board layout"
                value={view.layout}
                onChange={(layout) => setView({ layout })}
                options={[
                  { value: 'board', label: 'Columns' },
                  { value: 'list', label: 'List' },
                ]}
              />
            </Row>
            <Row
              title="Group sessions"
              description="By ticket puts every session of a ticket on one card."
            >
              <Segmented
                label="Group sessions"
                value={view.group}
                onChange={(group) => setView({ group })}
                options={[
                  { value: 'tickets', label: 'By ticket' },
                  { value: 'sessions', label: 'By session' },
                ]}
              />
            </Row>
          </Group>

          <Group title="Projects on the board">
            {!projects ? (
              <div className="p-5">
                <Skeleton className="h-5 w-48" />
              </div>
            ) : projects.length === 0 ? (
              <p className="px-5 py-4 text-muted-foreground">No project yet.</p>
            ) : (
              projects.map((p) => (
                <ProjectRow
                  key={p.id}
                  name={p.name}
                  detail={`${p.sessions} ${p.sessions === 1 ? 'session' : 'sessions'}${p.repoPath ? ` · ${p.repoPath}` : ''}`}
                  shown={!hidden.has(p.id)}
                  onChange={(shown) => {
                    const next = new Set(hidden);
                    if (shown) next.delete(p.id);
                    else next.add(p.id);
                    save({ hiddenProjects: [...next] });
                  }}
                />
              ))
            )}
          </Group>

          <Group title="Trash">
            <RetentionField
              value={settings.trashRetentionDays}
              onSave={(trashRetentionDays) =>
                save({ trashRetentionDays }, `Trashed items are kept ${trashRetentionDays} days`)
              }
            />
          </Group>
        </div>
      )}
    </PageFrame>
  );
}

function ProjectRow({
  name,
  detail,
  shown,
  onChange,
}: {
  name: string;
  detail: string;
  shown: boolean;
  onChange: (shown: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-4 px-5 py-3">
      <div className="min-w-0">
        <Label htmlFor={id} className="font-medium">
          {name}
        </Label>
        <p className="truncate text-muted-foreground text-xs">{detail}</p>
      </div>
      <Switch
        id={id}
        checked={shown}
        onCheckedChange={onChange}
        aria-label={`Show ${name} on the board`}
      />
    </div>
  );
}
