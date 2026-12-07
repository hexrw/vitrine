import { useParams } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { SkillsPage } from '@/features/skills/skills-page';

export function SkillsRoute(): ReactNode {
  const { id } = useParams({ from: '/skills/{-$id}' });
  return <SkillsPage id={id ?? null} />;
}
