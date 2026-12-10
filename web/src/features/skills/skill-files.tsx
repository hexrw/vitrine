// A skill's folder: every file in it as a tree, and the one chosen shown as text below it. A link
// out of the folder is listed and never opened; a file that is not text, or is too large, says so
// instead of showing. Read-only.
import type { SkillFileEntry } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { FileText, Folder, Link2, X } from 'lucide-react';
import { useState } from 'react';
import { skillFileQuery } from '@/api/skills';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { bytes } from '@/lib/format';
import { SKILLS } from '@/lib/glossary-skills';
import { cn } from '@/lib/utils';

const depthOf = (path: string) => path.split('/').length - 1;
const nameOf = (path: string) => path.split('/').pop() ?? path;

function FileViewer({ id, path, onClose }: { id: string; path: string; onClose: () => void }) {
  const file = useQuery(skillFileQuery(id, path));
  return (
    <section
      aria-label={path}
      data-skill-file={path}
      className="mt-3 overflow-hidden rounded-xl border border-black/[0.06] dark:border-white/[0.08]"
    >
      <div className="flex min-w-0 items-center gap-2 bg-fill/60 py-1 pr-1 pl-3">
        <p className="min-w-0 flex-1 truncate font-medium text-sm">{path}</p>
        {file.data && (
          <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
            {bytes(file.data.size)}
          </span>
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={SKILLS.fileClose}
          onClick={onClose}
          className="pointer-coarse:size-11"
        >
          <X aria-hidden="true" />
        </Button>
      </div>
      {file.data ? (
        file.data.text === null ? (
          <p className="px-3 py-2 text-muted-foreground text-sm">
            {file.data.reason === 'tooLarge'
              ? SKILLS.fileTooLarge(bytes(file.data.size))
              : SKILLS.fileBinary}
          </p>
        ) : (
          <pre className="max-h-[60dvh] overflow-auto px-3 py-2.5 font-mono text-[0.78125rem] leading-relaxed">
            {file.data.text}
          </pre>
        )
      ) : file.error ? (
        <p role="alert" className="px-3 py-2 text-muted-foreground text-sm">
          {file.error.message}
        </p>
      ) : (
        <div className="p-3">
          <Skeleton className="h-24 w-full" />
        </div>
      )}
    </section>
  );
}

export function SkillFiles({
  id,
  files,
  cut,
}: {
  id: string;
  files: readonly SkillFileEntry[];
  cut: boolean;
}) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div>
      <ul className="grid grid-cols-[minmax(0,1fr)] text-sm" aria-label={SKILLS.files}>
        {files.map((f) => {
          const Icon = f.link ? Link2 : f.dir ? Folder : FileText;
          const readable = !f.dir && !f.outside;
          const inner = (
            <>
              <Icon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
              <span className={cn('min-w-0 flex-1 truncate', f.dir && 'text-muted-foreground')}>
                {nameOf(f.path)}
              </span>
              {f.outside ? (
                <span className="shrink-0 text-muted-foreground text-xs">{SKILLS.fileOutside}</span>
              ) : (
                f.size !== null && (
                  <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
                    {bytes(f.size)}
                  </span>
                )
              )}
            </>
          );
          const indent = { paddingLeft: `${0.5 + depthOf(f.path) * 1.1}rem` };
          return (
            <li key={f.path}>
              {readable ? (
                <button
                  type="button"
                  aria-label={SKILLS.fileOpen(f.path)}
                  aria-pressed={open === f.path}
                  onClick={() => setOpen(open === f.path ? null : f.path)}
                  style={indent}
                  className="flex h-7 w-full min-w-0 items-center gap-2 rounded-lg pr-2 text-left outline-none hover:bg-fill/60 focus-visible:ring-2 focus-visible:ring-ring/50 aria-pressed:bg-fill pointer-coarse:h-11"
                >
                  {inner}
                </button>
              ) : (
                <div
                  style={indent}
                  className="flex h-7 min-w-0 items-center gap-2 pr-2 pointer-coarse:h-11"
                >
                  {inner}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {cut && <p className="mt-1 px-2 text-muted-foreground text-xs">{SKILLS.filesCut}</p>}
      {open && <FileViewer key={open} id={id} path={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
