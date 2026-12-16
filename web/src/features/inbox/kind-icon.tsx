// Each kind of notification's icon (the kinds: src/shared/inbox-kinds.ts); a kind this build does
// not know shows a bell.
import {
  AlarmClock,
  AlarmClockOff,
  Archive,
  ArrowDownToLine,
  Bell,
  CircleAlert,
  CircleCheck,
  CircleDollarSign,
  Database,
  Flame,
  Gauge,
  Hourglass,
  type LucideIcon,
  MessageSquareText,
  MessageSquareX,
  Moon,
  Puzzle,
  RotateCw,
  ServerCog,
  ShieldCheck,
} from 'lucide-react';

const ICONS: Record<string, LucideIcon> = {
  note: MessageSquareText,
  done: CircleCheck,
  problem: CircleAlert,
  answer: MessageSquareX,
  resumed: RotateCw,
  slept: Moon,
  archived: Archive,
  'helper-limit': Gauge,
  'master-limit': Gauge,
  'plugin-update': Puzzle,
  cache: Hourglass,
  store: Database,
  daemon: ServerCog,
  'heavy-use': Flame,
  'auto-accepted': ShieldCheck,
  import: ArrowDownToLine,
  'wake-held': AlarmClockOff,
  'wake-limit': CircleDollarSign,
  'wake-owner': AlarmClock,
};

export const kindIcon = (kind: string): LucideIcon => ICONS[kind] ?? Bell;
