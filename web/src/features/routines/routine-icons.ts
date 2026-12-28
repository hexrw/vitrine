import {
  Check,
  Copy,
  History,
  type LucideIcon,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  SkipForward,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import type { RoutineMenuAction } from '@/lib/glossary-routines';

/** Each action's icon, on its button and in the menu. */
export const ROUTINE_ICONS = {
  run: Play,
  skip: SkipForward,
  unskip: Undo2,
  pause: Pause,
  resume: RotateCcw,
  accept: Check,
  decline: X,
  history: History,
  edit: Pencil,
  duplicate: Copy,
  delete: Trash2,
} satisfies Record<RoutineMenuAction, LucideIcon>;
