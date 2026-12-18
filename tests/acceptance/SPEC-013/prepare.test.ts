import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { prepareRelease } from '../../../src/release/command.ts';
import {
  armedRepo,
  cleanup,
  FakeRelease,
  manifestPath,
  releaseOwner,
  releasePull,
  token,
} from './support.ts';

afterAll(cleanup);

describe('SPEC-013 release preparation', () => {
  it('AC1: prepare run twice keeps one develop to main pull request and a stable manifest', async () => {
    const fx = await armedRepo();
    const adapter = new FakeRelease(fx.develop);
    const deps = { adapter, token, specState: fx.specState };

    const first = await prepareRelease(fx.root, 'v0.2.0', deps);
    const manifestOnce = await readFile(join(fx.root, manifestPath('v0.2.0')), 'utf8');
    const second = await prepareRelease(fx.root, 'v0.2.0', deps);
    const manifestTwice = await readFile(join(fx.root, manifestPath('v0.2.0')), 'utf8');

    expect(first).toMatchObject({ version: 'v0.2.0', pull: releasePull, created: true });
    expect(second).toMatchObject({ pull: releasePull, created: false, digest: first.digest });
    expect(manifestTwice).toBe(manifestOnce);
    expect(adapter.count('createPull')).toBe(1);
    expect(adapter.pulls).toHaveLength(1);

    const pull = adapter.pull(releasePull);
    expect(pull).toMatchObject({ base: 'main', head: 'develop', headSha: fx.develop });
    expect(pull.title).toBe('Release v0.2.0');
    expect(pull.body).toContain('SPEC-002');
    expect(pull.body).toContain('SPEC-003');
    expect(pull.body).not.toContain(first.digest);
    expect(pull.body).not.toContain(token);

    const manifest = JSON.parse(manifestOnce);
    expect(manifest).toMatchObject({
      version: 'v0.2.0',
      previous: 'v0.1.0',
      base: 'main',
      head: fx.develop,
      issues: [22, 23, 30, 31, 32],
      digest: first.digest,
    });
    expect(manifest.specs).toEqual([
      { id: 'SPEC-002', issue: 22, commits: [fx.batch[0]] },
      { id: 'SPEC-003', issue: 23, commits: [fx.batch[1]] },
    ]);
    expect(manifest.commits.map((commit: { sha: string }) => commit.sha).sort()).toEqual(
      [...fx.batch].sort(),
    );
    expect(JSON.stringify(first)).not.toContain(token);
  });

  it('AC1: prepare refuses a batch that contains a spec not merged in its verified ledger', async () => {
    const fx = await armedRepo();
    fx.states['SPEC-003'] = { issue: 23, merged: false };
    const adapter = new FakeRelease(fx.develop);

    await expect(
      prepareRelease(fx.root, 'v0.2.0', { adapter, token, specState: fx.specState }),
    ).rejects.toThrow(/SPEC-003/);
    expect(adapter.count('createPull')).toBe(0);
    expect(adapter.pulls).toHaveLength(0);
  });

  it('AC2: prepare sets owner, labels, milestone and the Project #6 fields on the release PR', async () => {
    const fx = await armedRepo();
    const adapter = new FakeRelease(fx.develop);
    await prepareRelease(fx.root, 'v0.2.0', { adapter, token, specState: fx.specState });

    const pull = adapter.pull(releasePull);
    expect(pull.assignees).toEqual([releaseOwner]);
    expect(pull.labels).toEqual(expect.arrayContaining(['release', 'P1']));
    expect(pull.milestone).toBe(2);
    expect(adapter.itemCount(pull.id)).toBe(1);
    expect(adapter.fieldText(pull.id, 'Workspace')).toBe('software-factory');
    expect(adapter.fieldText(pull.id, 'Kind')).toBe('infra');
    expect(adapter.fieldText(pull.id, 'Status')).toBe('In review');
    expect(adapter.fieldText(pull.id, 'Sprint')).toBe('Sprint 1');
  });

  it('AC2: a later prepare repairs drifted metadata and then writes nothing', async () => {
    const fx = await armedRepo();
    const adapter = new FakeRelease(fx.develop);
    const deps = { adapter, token, specState: fx.specState };
    await prepareRelease(fx.root, 'v0.2.0', deps);
    const pull = adapter.pull(releasePull);

    adapter.patchPull(releasePull, {
      assignees: ['someone-else'],
      labels: ['stale'],
      milestone: null,
    });
    const itemId = adapter.itemIdOf(pull.id);
    if (!itemId) throw new Error('release PR has no Project item');
    await adapter.setField('PVT_1', itemId, 'F_STATUS', { singleSelectOptionId: 'OPT_BACKLOG' });

    const repaired = await prepareRelease(fx.root, 'v0.2.0', deps);
    expect(repaired).toMatchObject({ pull: releasePull, created: false });
    const after = adapter.pull(releasePull);
    expect(after.assignees).toContain(releaseOwner);
    expect(after.labels).toEqual(expect.arrayContaining(['release', 'P1']));
    expect(after.milestone).toBe(2);
    expect(adapter.fieldText(pull.id, 'Status')).toBe('In review');

    const settled = adapter.writes();
    await prepareRelease(fx.root, 'v0.2.0', deps);
    expect(adapter.writes()).toBe(settled);
  });

  it('AC3: prepare refuses and lists each batch issue missing from the Development field', async () => {
    const fx = await armedRepo();
    const adapter = new FakeRelease(fx.develop);
    adapter.links = [22, 30];

    const outcome = await prepareRelease(fx.root, 'v0.2.0', {
      adapter,
      token,
      specState: fx.specState,
    }).catch((error: unknown) => error);
    expect(outcome).toBeInstanceOf(Error);
    const message = outcome instanceof Error ? outcome.message : '';
    const missing = [23, 31, 32];
    for (const issue of missing) {
      expect(message).toMatch(new RegExp(`(?<!\\d)#?${issue}(?!\\d)`));
    }
    const lines = message.split('\n');
    for (const line of lines) {
      const hits = missing.filter((issue) => new RegExp(`(?<!\\d)#?${issue}(?!\\d)`).test(line));
      expect(hits.length).toBeLessThanOrEqual(1);
    }
    expect(message).not.toMatch(/(?<!\d)#?22(?!\d)/);
    expect(adapter.tags.size).toBe(0);
  });

  it('AC3: prepare succeeds when every batch issue is linked in the Development field', async () => {
    const fx = await armedRepo();
    const adapter = new FakeRelease(fx.develop);
    adapter.links = [22, 23, 30, 31, 32];

    const result = await prepareRelease(fx.root, 'v0.2.0', {
      adapter,
      token,
      specState: fx.specState,
    });
    expect(result).toMatchObject({ pull: releasePull, created: true });
    expect(adapter.count('developmentIssues')).toBeGreaterThan(0);
  });
});
