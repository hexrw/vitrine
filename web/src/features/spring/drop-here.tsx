// While a file is dragged over the window, the prompt box shows where it can be let go and whose
// message it goes into (docs/chat.md, "A file carried to another session").
import { useQuery } from '@tanstack/react-query';
import { hostedSessionsQuery } from '@/api/hosted';
import { BOX } from '@/lib/glossary-chat';
import { hostedTitle } from '@/lib/hosted';
import { useFileDrag } from './spring-store';

export function DropHere({ hostedId }: { hostedId: string }) {
  return useFileDrag() ? <Target hostedId={hostedId} /> : null;
}

function Target({ hostedId }: { hostedId: string }) {
  const sessions = useQuery({ ...hostedSessionsQuery, retry: false }).data?.sessions;
  const session = sessions?.find((s) => s.id === hostedId);
  return (
    <div
      data-drop-here=""
      className="pointer-events-none absolute -inset-1 z-20 rounded-xl bg-tint ring-2 ring-ring/25 phone:rounded-2xl"
    >
      <p className="absolute top-0 left-1/2 max-w-[calc(100%-1rem)] -translate-x-1/2 -translate-y-1/2 truncate rounded-full border bg-card px-3 py-1 font-medium text-tint-ink text-xs">
        {session ? BOX.attach.dropTo(hostedTitle(session)) : BOX.attach.drop}
      </p>
    </div>
  );
}
