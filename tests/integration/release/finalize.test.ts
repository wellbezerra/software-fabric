import { afterEach, expect, test } from 'vitest';
import { finalizeRelease, prepareRelease } from '../../../src/release/command.ts';
import { cleanup, fixture, ownerMerges } from './fixture.ts';

afterEach(cleanup);

async function prepared() {
  const f = fixture();
  await prepareRelease(f.root, 'v0.2.0', f.deps);
  f.state.calls.length = 0;
  return f;
}
const untouched = (f: Awaited<ReturnType<typeof prepared>>) => {
  expect(f.state.tags.size).toBe(0);
  expect(f.state.labels.size).toBe(0);
};

test('AC4: refuses an open PR and an unapproved head', async () => {
  const f = await prepared();
  await expect(finalizeRelease(f.root, 'v0.2.0', f.deps)).rejects.toThrow('still open');
  ownerMerges(f);
  f.state.reviews[0] = { login: 'boss', state: 'APPROVED', commit: 'b'.repeat(40) };
  await expect(finalizeRelease(f.root, 'v0.2.0', f.deps)).rejects.toThrow('exact head');
  f.state.reviews[0] = { login: 'other', state: 'APPROVED', commit: f.head };
  await expect(finalizeRelease(f.root, 'v0.2.0', f.deps)).rejects.toThrow('has not approved');
  untouched(f);
});

test('AC4: refuses a stale manifest, a wrong base and missing links', async () => {
  const f = await prepared();
  ownerMerges(f);
  const pull = f.state.pulls[0];
  if (!pull) throw new Error('no PR');
  f.state.linked = [11];
  await expect(finalizeRelease(f.root, 'v0.2.0', f.deps)).rejects.toThrow('#12');
  f.state.linked = [11, 12, 20];
  pull.base = 'develop';
  await expect(finalizeRelease(f.root, 'v0.2.0', f.deps)).rejects.toThrow('not main');
  pull.base = 'main';
  await expect(
    finalizeRelease(f.root, 'v0.2.0', {
      ...f.deps,
      specState: (_r, id) => ({ issue: id === 'SPEC-001' ? 99 : 12, merged: true }),
    }),
  ).rejects.toThrow('stale manifest');
  pull.headSha = 'c'.repeat(40);
  await expect(finalizeRelease(f.root, 'v0.2.0', f.deps)).rejects.toThrow('stale manifest');
  untouched(f);
  expect(f.state.calls).toEqual([]);
});

test('AC5: tags the merge commit and labels exactly the manifest spec issues', async () => {
  const f = await prepared();
  ownerMerges(f, 'd'.repeat(40));
  const result = await finalizeRelease(f.root, 'v0.2.0', f.deps);
  expect(result).toMatchObject({ tag: 'd'.repeat(40), tagCreated: true, labeled: [11, 12] });
  expect(f.state.tags.get('v0.2.0')).toBe('d'.repeat(40));
  expect([...f.state.labels]).toEqual([
    [11, ['v0.2.0']],
    [12, ['v0.2.0']],
  ]);
});

test('AC5: refuses when the owner did not perform the merge', async () => {
  const f = await prepared();
  ownerMerges(f);
  const pull = f.state.pulls[0];
  if (pull) pull.mergedBy = 'someone';
  await expect(finalizeRelease(f.root, 'v0.2.0', f.deps)).rejects.toThrow('not merged by owner');
  untouched(f);
});

test('AC6: a retry after a partial finalize reuses identical effects once', async () => {
  const f = await prepared();
  ownerMerges(f);
  const failing = f.adapter.addLabel;
  f.adapter.addLabel = async (issue, label) => {
    if (issue === 12) throw new Error('lost response');
    await failing(issue, label);
  };
  await expect(finalizeRelease(f.root, 'v0.2.0', f.deps)).rejects.toThrow('lost response');
  f.adapter.addLabel = failing;
  const result = await finalizeRelease(f.root, 'v0.2.0', f.deps);
  expect(result).toMatchObject({ tagCreated: false, labeled: [12] });
  expect(f.state.calls.filter((c) => c === 'createTag')).toHaveLength(1);
  const again = await finalizeRelease(f.root, 'v0.2.0', f.deps);
  expect(again).toMatchObject({ tagCreated: false, labeled: [] });
  expect(f.state.labels.get(11)).toEqual(['v0.2.0']);
});

test('AC6: a conflicting tag or foreign version label refuses and never moves', async () => {
  const f = await prepared();
  ownerMerges(f);
  f.state.tags.set('v0.2.0', 'e'.repeat(40));
  await expect(finalizeRelease(f.root, 'v0.2.0', f.deps)).rejects.toThrow('never moved');
  expect(f.state.tags.get('v0.2.0')).toBe('e'.repeat(40));
  expect(f.state.labels.size).toBe(0);
  f.state.tags.clear();
  f.state.labels.set(99, ['v0.2.0']);
  await expect(finalizeRelease(f.root, 'v0.2.0', f.deps)).rejects.toThrow('not in the manifest');
  expect(f.state.tags.size).toBe(0);
});

test('AC4: refuses a merged release PR that has no owner review at all', async () => {
  const f = await prepared();
  ownerMerges(f);
  f.state.reviews.length = 0;
  await expect(finalizeRelease(f.root, 'v0.2.0', f.deps)).rejects.toThrow('has not approved');
  untouched(f);
  expect(f.state.calls).toEqual([]);
});
