// Ticket sources' GitHub Project: which of GitHub's own boards gives the project's tickets board its
// columns (docs/tickets-board.md). The ones linked to the repository by their titles, none, or any by
// its address, which the server takes apart.
import type { GitHubProjectRef } from '@shared/types';
import { type ReactNode, useId } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { PROJECT_ADDRESS, PROJECT_AUTO, projectChoices } from '@/lib/connections';
import { TICKET_SOURCES } from '@/lib/glossary-tickets';

export function GitHubProjectChoice({
  set,
  value,
  linked,
  byAddress,
  onChange,
}: {
  /** As it is saved: a choice of its own when it is not one of the linked. */
  set: string | null;
  /** As it is chosen or typed now; null for Automatic. */
  value: string | null;
  linked: readonly GitHubProjectRef[];
  /** The address is being typed. */
  byAddress: boolean;
  onChange: (value: string | null, byAddress: boolean) => void;
}): ReactNode {
  const ids = { project: useId(), address: useId(), about: useId() };
  return (
    <div className="grid gap-1.5">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-1.5">
          <Label htmlFor={ids.project} className="text-sm">
            {TICKET_SOURCES.githubProject}
          </Label>
          <Select
            value={byAddress ? PROJECT_ADDRESS : (value ?? PROJECT_AUTO)}
            onValueChange={(next) =>
              next === PROJECT_ADDRESS
                ? onChange(null, true)
                : onChange(next === PROJECT_AUTO ? null : next, false)
            }
          >
            <SelectTrigger
              id={ids.project}
              size="sm"
              className="w-full"
              aria-describedby={ids.about}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {projectChoices(set, linked).map((choice) => (
                <SelectItem key={choice.value} value={choice.value}>
                  {choice.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {byAddress && (
          <div className="grid min-w-0 content-start gap-1.5">
            <Label htmlFor={ids.address} className="text-sm">
              {TICKET_SOURCES.projectAddress}
            </Label>
            <Input
              id={ids.address}
              type="url"
              autoComplete="off"
              spellCheck={false}
              value={value ?? ''}
              placeholder={TICKET_SOURCES.projectAddressHint}
              onChange={(event) => onChange(event.target.value.trim() || null, true)}
              className="h-8"
            />
          </div>
        )}
      </div>
      <p id={ids.about} className="text-muted-foreground text-xs">
        {TICKET_SOURCES.githubProjectAbout}
        {linked.length === 0 && ` ${TICKET_SOURCES.githubProjectUnread}`}
      </p>
    </div>
  );
}
