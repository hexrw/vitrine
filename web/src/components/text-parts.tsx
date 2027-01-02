// Words somebody wrote, drawn in their parts (lib/overview.ts): their points as a list, the rest as
// written. A session's summary on its Overview, and a notice's text in the Inbox.
import type { ReactNode } from 'react';
import type { SummaryPart } from '@/lib/overview';

export function TextParts({ parts }: { parts: readonly SummaryPart[] }): ReactNode {
  return parts.map((part) =>
    part.kind === 'list' ? (
      <ul key={part.lines[0]?.at} className="list-disc pl-5">
        {part.lines.map((line) => (
          <li key={line.at}>{line.text}</li>
        ))}
      </ul>
    ) : (
      <p key={part.lines[0]?.at}>{part.lines.map((line) => line.text).join('\n')}</p>
    ),
  );
}
