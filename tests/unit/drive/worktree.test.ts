import { expect, it } from 'vitest';
import { isSpecWorktree } from '../../../src/run/worktree.ts';

it('recognises only the spec checkout of the same spec', () => {
  expect(isSpecWorktree('/repo/.factory/worktrees/SPEC-009', 'SPEC-009')).toBe(true);
  expect(isSpecWorktree('/repo/.factory/worktrees/SPEC-009/', 'SPEC-009')).toBe(true);
  expect(isSpecWorktree('/repo/.factory/worktrees/SPEC-009', 'SPEC-010')).toBe(false);
  expect(isSpecWorktree('/repo', 'SPEC-009')).toBe(false);
  expect(isSpecWorktree('/repo/worktrees/SPEC-009', 'SPEC-009')).toBe(false);
});
