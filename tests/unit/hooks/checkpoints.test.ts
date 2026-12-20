import { expect, it } from 'vitest';
import { project, serialize } from '../../../src/checkpoint/index.ts';
import { checkCheckpoints } from '../../../src/hooks/index.ts';

const tip = 'a'.repeat(64);
const events = [
  { spec: 'SPEC-019', issue: 25, to: 'validating', ts: '2026-12-20T10:00:00.000Z', round: 1 },
  { spec: 'SPEC-019', issue: 25, to: 'blocked', ts: '2026-12-20T11:00:00.000Z' },
];

it('projects the last state, the latest round and the last timestamp', () => {
  expect(project(events, tip)).toEqual({
    schema: 'checkpoint.v1',
    spec: 'SPEC-019',
    issue: 25,
    state: 'blocked',
    tip,
    round: 1,
    ts: '2026-12-20T11:00:00.000Z',
  });
});

it('accepts a staged checkpoint equal to the projection and refuses any other', () => {
  const good = serialize(project(events, tip));
  const file = (content: string) => [
    { path: 'docs/checkpoints/SPEC-019.json', size: content.length, content },
  ];
  expect(checkCheckpoints(file(good), () => good)).toEqual([]);
  expect(checkCheckpoints(file(`${good} `), () => good)).toHaveLength(1);
  expect(checkCheckpoints(file(good), () => null)).toHaveLength(1);
  expect(
    checkCheckpoints([{ path: 'docs/checkpoints/x.txt', size: 1, content: 'x' }], () => good),
  ).toHaveLength(1);
});
