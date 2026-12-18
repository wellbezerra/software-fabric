import { expect, it } from 'vitest';
import { packageName } from '../../src/index.ts';

it('returns the package name', () => {
  expect(packageName()).toBe('software-fabric');
});
