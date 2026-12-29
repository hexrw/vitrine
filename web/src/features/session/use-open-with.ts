// The desktop app's Open in … for a session (lib/open-with.ts): which programs it means here, and the
// one function that every menu, the palette and a changed file run it by. Nothing in a browser.
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { settingsQuery } from '@/api/queries';
import { canOpen, type FilePlace, openFile, openFolder, programsHere } from '@/lib/desktop-app';
import { OPEN_WITH } from '@/lib/glossary-menus';
import { OPEN_PLACE, type OpenAction, type OpenWith, openWith } from '@/lib/open-with';
import { onMac } from '../shortcuts/keys-view';

/** The editors and terminals on this computer, asked again after a while: one may be installed. */
export const useProgramsHere = () =>
  useQuery({
    queryKey: ['desktop-programs'],
    queryFn: () => programsHere(window),
    enabled: canOpen(window),
    staleTime: 60_000,
  }).data;

export function useOpenWith(): OpenWith | null {
  const here = useProgramsHere();
  const settings = useQuery(settingsQuery).data?.settings;
  return openWith(here, settings, onMac());
}

const say = (why: string | null) => {
  if (why) toast.error(why);
};

/** Opens a session's folder, by its id on the Sessions page or its Claude session's. */
export const runOpen = (session: string, action: OpenAction): void =>
  void openFolder(window, session, OPEN_PLACE[action], OPEN_WITH.refused).then(say);

/** Opens a file of a session's folder in the editor, or shows it there. */
export const runOpenFile = (session: string, file: string, place: FilePlace): void =>
  void openFile(window, session, file, place, OPEN_WITH.refused).then(say);
