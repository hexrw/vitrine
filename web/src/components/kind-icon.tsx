import { File, Image, Link, type LucideProps, Play, StickyNote, Workflow } from 'lucide-react';
import type { GroupKey } from '@/lib/kinds';

const ICONS = {
  video: Play,
  image: Image,
  diagram: Workflow,
  file: File,
  link: Link,
  note: StickyNote,
} satisfies Record<GroupKey, unknown>;

export function KindIcon({ group, ...props }: { group: GroupKey } & LucideProps) {
  const Icon = ICONS[group];
  return <Icon aria-hidden="true" {...props} />;
}
