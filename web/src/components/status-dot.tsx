// A session's status as its mark (components/state-shape.tsx), beside its title.
import type { SessionStatus } from '@shared/types';
import { type Shape, StateShape } from './state-shape';

const SHAPE: Record<SessionStatus, Shape> = {
  busy: 'working',
  waiting: 'waiting',
  idle: 'idle',
  ended: 'asleep',
};

export function StatusDot({ status, className }: { status: SessionStatus; className?: string }) {
  return <StateShape shape={SHAPE[status]} className={className} />;
}
