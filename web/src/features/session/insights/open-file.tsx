import type { DiffFile } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { sessionQuery } from '@/api/queries';
import { Button } from '@/components/ui/button';
import { OPEN_WITH } from '@/lib/glossary-menus';
import { atRoot } from '@/lib/open-with';
import { runOpenFile, useOpenWith } from '../use-open-with';

/**
 * In the desktop app, over an opened file's diff: the file in the person's editor, or shown in its
 * folder. For a file that is still there, in a session whose folder is the repository's own: the app
 * opens nothing outside that folder. `folder`: the repository's, as the diff shows it.
 */
export function OpenFile({
  sessionId,
  file,
  folder,
}: {
  sessionId: string;
  file: DiffFile;
  folder: string | null;
}) {
  const programs = useOpenWith();
  const { data } = useQuery({ ...sessionQuery(sessionId), enabled: programs !== null });
  if (!programs || file.status === 'deleted' || !atRoot(data?.session.cwd, folder)) return null;
  return (
    <div className="flex flex-wrap gap-1 pb-1" data-open-file="">
      {programs.editor && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => runOpenFile(sessionId, file.path, 'editor')}
        >
          {OPEN_WITH.openIn(programs.editor)}
        </Button>
      )}
      <Button variant="ghost" size="sm" onClick={() => runOpenFile(sessionId, file.path, 'files')}>
        {OPEN_WITH.showIn(programs.files)}
      </Button>
    </div>
  );
}
