import type { AppSettings, Density, Theme } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Monitor, Moon, Sun } from 'lucide-react';
import { useId } from 'react';
import { toast } from 'sonner';
import { usePatchSettings } from '@/api/mutations';
import { projectsQuery, settingsQuery } from '@/api/queries';
import { DaysField } from '@/components/days-field';
import { PageFrame, PageTitle } from '@/components/page-frame';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { BOARD, GROUP_BY, GROUP_LABEL, LAYOUT_LABEL, SKILLS_PAGE, TODO_PAGE } from '@/lib/glossary';
import { type BoardView, defaultViewWord, parseDefaultView } from '@/lib/search';
import { NotificationsSection } from './notifications-section';
import { ProvidersSection } from './providers-section';
import { Group, Row } from './settings-group';
import { SlotSection } from './slot-section';

const SEGMENTED = 'segmented grid auto-cols-fr grid-flow-col';

const THEME_WORD: Record<Theme, string> = {
  light: 'light',
  system: 'same as the system',
  dark: 'dark',
};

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

/** Days an open action item or question is kept without a change. */
function ExpiryField({ value, onSave }: { value: number; onSave: (days: number) => void }) {
  const id = useId();
  return (
    <Row
      title="Expire open items after"
      htmlFor={id}
      description={`An action item or question in ${TODO_PAGE} that nobody changes for this many days expires; then it goes for good with the trash's retention.`}
    >
      <DaysField id={id} value={value} onSave={onSave} />
    </Row>
  );
}

/** Days a deleted skill waits in the skills trash. */
function SkillsTrashField({ value, onSave }: { value: number; onSave: (days: number) => void }) {
  const id = useId();
  return (
    <Row
      title="Keep deleted skills for"
      htmlFor={id}
      description={`A skill deleted on the ${SKILLS_PAGE} page waits in its trash this many days, then goes for good.`}
    >
      <DaysField id={id} value={value} onSave={onSave} />
    </Row>
  );
}

/** Days a trashed item is kept. */
function RetentionField({ value, onSave }: { value: number; onSave: (days: number) => void }) {
  const id = useId();
  return (
    <Row
      title="Keep trashed items for"
      htmlFor={id}
      description="Removed items and their files are deleted for good after this many days, unless restored."
    >
      <DaysField id={id} value={value} onSave={onSave} />
    </Row>
  );
}

export function SettingsPage() {
  useDocumentTitle('Settings');
  const settings = useQuery(settingsQuery).data?.settings;
  const projects = useQuery(projectsQuery).data?.projects;
  const patch = usePatchSettings();

  // Every change saves at once and says so; one toast at a time (the newest replaces it).
  const save = (change: Partial<AppSettings>, done: string) =>
    patch.mutate(change, {
      onSuccess: () => toast.success(done, { id: 'settings-saved' }),
      onError: (error) =>
        toast.error('Could not save the setting', {
          id: 'settings-saved',
          description: error.message,
        }),
    });

  const view = parseDefaultView(settings?.defaultView);
  const setView = (next: Partial<BoardView>, done: string) =>
    save({ defaultView: defaultViewWord({ ...view, ...next }) }, done);
  const hidden = new Set(settings?.hiddenProjects ?? []);

  return (
    <PageFrame crumb="Settings" underBoard={false}>
      <PageTitle>Settings</PageTitle>
      <p className="mt-1 text-muted-foreground">Saved for every browser that opens this Vitrine.</p>
      {!settings ? (
        <div role="status" aria-label="Loading the settings" className="mt-6 grid max-w-6xl gap-3">
          <Skeleton className="h-32 rounded-2xl" />
          <Skeleton className="h-40 rounded-2xl" />
        </div>
      ) : (
        <div className="mt-6 max-w-6xl">
          <Group title="Appearance" description="How Vitrine looks in every browser.">
            <Row title="Theme" description="Light, dark, or whatever the system uses.">
              <Segmented<Theme>
                label="Theme"
                value={settings.theme}
                onChange={(theme) => save({ theme }, `Theme: ${THEME_WORD[theme]}`)}
                options={[
                  { value: 'light', label: 'Light', icon: Sun },
                  { value: 'system', label: 'System', icon: Monitor },
                  { value: 'dark', label: 'Dark', icon: Moon },
                ]}
              />
            </Row>
            <Row
              title="Board density"
              description="Comfortable cards show a picture; compact ones are a single line, three times as many on a screen."
            >
              <Segmented<Density>
                label="Board density"
                value={settings.density}
                onChange={(density) =>
                  save(
                    { density },
                    density === 'compact' ? 'Board cards: compact' : 'Board cards: comfortable',
                  )
                }
                options={[
                  { value: 'comfortable', label: 'Comfortable' },
                  { value: 'compact', label: 'Compact' },
                ]}
              />
            </Row>
          </Group>

          <Group title={BOARD} description="What the board shows when it opens.">
            <Row
              title="Opens as"
              description="The layout the board shows until you switch it: its sections top to bottom, a column per status, or a list."
            >
              <Segmented
                label="Board layout"
                value={view.layout}
                onChange={(layout) =>
                  setView({ layout }, `Board opens as: ${LAYOUT_LABEL[layout]}`)
                }
                options={(['board', 'columns', 'list'] as const).map((value) => ({
                  value,
                  label: LAYOUT_LABEL[value],
                }))}
              />
            </Row>
            <Row
              title={GROUP_BY}
              description="Tickets puts every session of a ticket on one card; Sessions gives each session its own."
            >
              <Segmented
                label={GROUP_BY}
                value={view.group}
                onChange={(group) => setView({ group }, `${GROUP_BY}: ${GROUP_LABEL[group]}`)}
                options={(['tickets', 'sessions'] as const).map((value) => ({
                  value,
                  label: GROUP_LABEL[value],
                }))}
              />
            </Row>
          </Group>

          <Group
            title="Projects on the board"
            description="A hidden project's sessions stay in Vitrine; the board leaves them out."
          >
            {!projects ? (
              <div className="p-5">
                <Skeleton className="h-5 w-48" />
              </div>
            ) : projects.length === 0 ? (
              <p className="px-5 py-4 text-muted-foreground">No project yet.</p>
            ) : (
              // Two columns on a wide screen; the lines between are the gaps over the border colour.
              <div className="grid gap-px bg-border xl:grid-cols-2 xl:[&>*:last-child:nth-child(odd)]:col-span-2">
                {projects.map((p) => (
                  <ProjectRow
                    key={p.id}
                    name={p.name}
                    detail={`${p.sessions} ${p.sessions === 1 ? 'session' : 'sessions'}${p.repoPath ? ` · ${p.repoPath}` : ''}`}
                    shown={!hidden.has(p.id)}
                    onChange={(shown) => {
                      const next = new Set(hidden);
                      if (shown) next.delete(p.id);
                      else next.add(p.id);
                      save(
                        { hiddenProjects: [...next] },
                        shown ? `${p.name} is on the board` : `${p.name} is hidden from the board`,
                      );
                    }}
                  />
                ))}
              </div>
            )}
          </Group>

          <NotificationsSection settings={settings} save={save} />

          <SlotSection />

          <ProvidersSection />

          <Group
            title="Retention"
            description="How long removed items and open action items wait before they go."
          >
            <RetentionField
              value={settings.trashRetentionDays}
              onSave={(trashRetentionDays) =>
                save({ trashRetentionDays }, `Trashed items are kept ${trashRetentionDays} days`)
              }
            />
            <ExpiryField
              value={settings.todoExpiryDays ?? 30}
              onSave={(todoExpiryDays) =>
                save({ todoExpiryDays }, `Open items expire after ${todoExpiryDays} days`)
              }
            />
            <SkillsTrashField
              value={settings.skillsTrashDays ?? 30}
              onSave={(skillsTrashDays) =>
                save({ skillsTrashDays }, `Deleted skills are kept ${skillsTrashDays} days`)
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
    <div className="flex items-center justify-between gap-4 bg-card px-5 py-3">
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
