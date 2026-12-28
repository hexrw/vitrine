import {
  Check,
  History,
  type LucideIcon,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import type { RoutineMenuAction } from '@/lib/glossary-routines';

/** Each action's icon, on its button and in the menu. */
export const ROUTINE_ICONS = {
  run: Play,
  pause: Pause,
  resume: RotateCcw,
  accept: Check,
  decline: X,
  history: History,
  edit: Pencil,
  delete: Trash2,
} satisfies Record<RoutineMenuAction, LucideIcon>;
