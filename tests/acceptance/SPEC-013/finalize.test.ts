import { spawnSync } from 'node:child_process';
import { afterAll, describe, expect, it } from 'vitest';
import { finalizeRelease, prepareRelease } from '../../../src/release/command.ts';
import {
  armedRepo,
  cleanup,
  commit,
  FakeRelease,
  factoryScript,
  git,
  releaseOwner,
  releasePull,
  token,
} from './support.ts';

afterAll(cleanup);

// A release PR prepared at the develop head, then merged by the owner into main and approved
// by the owner on the exact head. Calls made while preparing are cleared.
async function readyToFinalize() {
  const fx = await armedRepo();
  const adapter = new FakeRelease(fx.develop);
  const deps = { adapter, token, specState: fx.specState };
  await prepareRelease(fx.root, 'v0.2.0', deps);
  adapter.mergePull(releasePull, releaseOwner, fx.main);
  adapter.reviewList = [{ login: releaseOwner, state: 'APPROVED', commit: fx.develop }];
  adapter.resetCalls();
  return { fx, adapter, deps };
}

async function refusal(run: () => Promise<unknown>): Promise<string> {
  const outcome = await run().then(
    () => null,
    (error: unknown) => error,
  );
  expect(outcome).toBeInstanceOf(Error);
  return outcome instanceof Error ? outcome.message : '';
}

function runCli(cwd: string, args: string[]) {
  return spawnSync(process.execPath, [factoryScript, 'release', ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GITHUB_APP_TOKEN: token },
    timeout: 10000,
  });
}

describe('SPEC-013 release finalization', () => {
  it('AC4: finalize refuses an open pull request without tagging or labelling', async () => {
    const { fx, adapter, deps } = await readyToFinalize();
    adapter.patchPull(releasePull, {
      state: 'open',
      merged: false,
      mergeSha: null,
      mergedBy: null,
    });

    const message = await refusal(() => finalizeRelease(fx.root, 'v0.2.0', deps));
    expect(message).not.toContain(token);
    expect(adapter.count('createTag')).toBe(0);
    expect(adapter.count('addLabel')).toBe(0);
    expect(adapter.tags.size).toBe(0);
  });

  it('AC4: finalize refuses when the owner has no approval on the exact head', async () => {
    const { fx, adapter, deps } = await readyToFinalize();
    adapter.reviewList = [
      { login: releaseOwner, state: 'APPROVED', commit: 'd'.repeat(40) },
      { login: 'someone-else', state: 'APPROVED', commit: fx.develop },
    ];

    await refusal(() => finalizeRelease(fx.root, 'v0.2.0', deps));
    expect(adapter.count('createTag')).toBe(0);
    expect(adapter.count('addLabel')).toBe(0);
    expect(adapter.tags.size).toBe(0);
  });

  it('AC4: finalize refuses a stale manifest when develop moved after prepare', async () => {
    const { fx, adapter, deps } = await readyToFinalize();
    const newHead = commit(fx.root, 'docs: refresh release notes');
    adapter.moveDevelop(newHead);
    adapter.reviewList = [{ login: releaseOwner, state: 'APPROVED', commit: newHead }];

    await refusal(() => finalizeRelease(fx.root, 'v0.2.0', deps));
    expect(adapter.count('createTag')).toBe(0);
    expect(adapter.count('addLabel')).toBe(0);
    expect(adapter.tags.size).toBe(0);
  });

  it('AC4: finalize refuses a pull request whose base is not main', async () => {
    const { fx, adapter, deps } = await readyToFinalize();
    adapter.patchPull(releasePull, { base: 'develop' });

    await refusal(() => finalizeRelease(fx.root, 'v0.2.0', deps));
    expect(adapter.count('createTag')).toBe(0);
    expect(adapter.count('addLabel')).toBe(0);
    expect(adapter.tags.size).toBe(0);
  });

  it('AC4: finalize refuses a pull request merged by someone other than the owner', async () => {
    const { fx, adapter, deps } = await readyToFinalize();
    adapter.patchPull(releasePull, { mergedBy: 'someone-else' });

    await refusal(() => finalizeRelease(fx.root, 'v0.2.0', deps));
    expect(adapter.count('createTag')).toBe(0);
    expect(adapter.count('addLabel')).toBe(0);
    expect(adapter.tags.size).toBe(0);
  });

  it('AC4: finalize refuses when a batch issue is missing from the Development field', async () => {
    const { fx, adapter, deps } = await readyToFinalize();
    adapter.links = [22, 23, 30, 32];

    const message = await refusal(() => finalizeRelease(fx.root, 'v0.2.0', deps));
    expect(message).toMatch(/(?<!\d)#?31(?!\d)/);
    expect(adapter.count('createTag')).toBe(0);
    expect(adapter.count('addLabel')).toBe(0);
    expect(adapter.tags.size).toBe(0);
  });

  it('AC4: the CLI exits 2 on a usage error and does not print the token', async () => {
    const fx = await armedRepo();
    const run = runCli(fx.root, ['finalize']);
    expect(run.status).toBe(2);
    expect(run.stderr.length).toBeGreaterThan(0);
    expect(`${run.stdout}${run.stderr}`).not.toContain(token);
  });

  it('AC4: the CLI exits 1 when the factory is not armed and creates no tag', async () => {
    const fx = await armedRepo(false);
    const run = runCli(fx.root, ['finalize', 'v0.2.0']);
    expect(run.status).toBe(1);
    expect(run.stderr.length).toBeGreaterThan(0);
    expect(`${run.stdout}${run.stderr}`).not.toContain(token);
    expect(git(fx.root, ['tag', '--list', 'v0.2.0'])).toBe('');
  });

  it('AC5: finalize tags the verified merge commit and labels exactly the manifest specs', async () => {
    const { fx, adapter, deps } = await readyToFinalize();

    const result = await finalizeRelease(fx.root, 'v0.2.0', deps);
    expect(result).toMatchObject({
      version: 'v0.2.0',
      pull: releasePull,
      tag: fx.main,
      tagCreated: true,
    });
    expect(
      adapter.calls.filter((call) => call.method === 'createTag').map((call) => call.args),
    ).toEqual([['v0.2.0', fx.main]]);
    expect(adapter.tags.get('v0.2.0')).toBe(fx.main);
    expect(await adapter.issuesLabeled('v0.2.0')).toEqual([22, 23]);
    expect(result.labeled.slice().sort((a, b) => a - b)).toEqual([22, 23]);
    for (const outside of [24, 30, 31, 32]) {
      expect(adapter.labelsOf(outside)).not.toContain('v0.2.0');
    }
    expect(adapter.labelsOf(21)).toEqual(['v0.1.0']);
  });

  it('AC6: a retry after a partial finalization reuses the tag and labels it has not yet written', async () => {
    const { fx, adapter, deps } = await readyToFinalize();
    adapter.tags.set('v0.2.0', fx.main);
    await adapter.addLabel(22, 'v0.2.0');
    adapter.resetCalls();

    const result = await finalizeRelease(fx.root, 'v0.2.0', deps);
    expect(result).toMatchObject({
      version: 'v0.2.0',
      tag: fx.main,
      tagCreated: false,
      pull: releasePull,
    });
    expect(adapter.count('createTag')).toBe(0);
    expect(
      adapter.calls.filter((call) => call.method === 'addLabel').map((call) => call.args),
    ).toEqual([[23, 'v0.2.0']]);
    expect(await adapter.issuesLabeled('v0.2.0')).toEqual([22, 23]);
  });

  it('AC6: finalize run again after success repeats no effect', async () => {
    const { fx, adapter, deps } = await readyToFinalize();
    const first = await finalizeRelease(fx.root, 'v0.2.0', deps);
    adapter.resetCalls();

    const second = await finalizeRelease(fx.root, 'v0.2.0', deps);
    expect(second).toMatchObject({ tag: first.tag, pull: first.pull, tagCreated: false });
    expect(adapter.count('createTag')).toBe(0);
    expect(adapter.count('addLabel')).toBe(0);
    expect(adapter.tags.get('v0.2.0')).toBe(fx.main);
    expect(await adapter.issuesLabeled('v0.2.0')).toEqual([22, 23]);
  });

  it('AC6: a conflicting v0.2.0 tag refuses and is never moved', async () => {
    const { fx, adapter, deps } = await readyToFinalize();
    adapter.tags.set('v0.2.0', fx.develop);

    await refusal(() => finalizeRelease(fx.root, 'v0.2.0', deps));
    expect(adapter.tags.get('v0.2.0')).toBe(fx.develop);
    expect(adapter.count('createTag')).toBe(0);
    expect(adapter.count('addLabel')).toBe(0);
    expect(await adapter.issuesLabeled('v0.2.0')).toEqual([]);
  });

  it('AC6: an issue outside the manifest already carrying the version label refuses', async () => {
    const { fx, adapter, deps } = await readyToFinalize();
    await adapter.addLabel(24, 'v0.2.0');
    adapter.resetCalls();

    await refusal(() => finalizeRelease(fx.root, 'v0.2.0', deps));
    expect(adapter.count('createTag')).toBe(0);
    expect(adapter.count('addLabel')).toBe(0);
    expect(adapter.tags.size).toBe(0);
    expect(await adapter.issuesLabeled('v0.2.0')).toEqual([24]);
  });
});
