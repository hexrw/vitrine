// In a chat with nothing said yet: what the project's latest sessions were started with, a line each
// over the box. A press puts one in the box, to change or to send; nothing goes by itself.
import { useQuery } from '@tanstack/react-query';
import { startQuery } from '@/api/hosted';
import { Line, lineClass } from '@/components/line';
import { TERMINAL } from '@/lib/glossary-terminal';

const SHOWN = 3;

export function RecentPrompts({
  project,
  onTake,
}: {
  /** The project's id. */
  project: string;
  onTake: (text: string) => void;
}) {
  const recent = useQuery({ ...startQuery(project), retry: false }).data?.recentPrompts;
  if (!recent || recent.length === 0) return null;
  return (
    <ul aria-label={TERMINAL.recentPrompts} data-chat-recent="" className="grid min-w-0">
      {recent.slice(0, SHOWN).map((text) => (
        <li key={text} className="min-w-0">
          <button
            type="button"
            title={text}
            aria-label={TERMINAL.takePrompt(text)}
            onClick={() => onTake(text)}
            className={lineClass()}
          >
            <Line
              mark={
                <span aria-hidden="true" className="font-mono text-muted-foreground">
                  ›
                </span>
              }
            >
              {text.replace(/\s+/g, ' ')}
            </Line>
          </button>
        </li>
      ))}
    </ul>
  );
}
