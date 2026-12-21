import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  cleanup,
  commitFactoryModels,
  createWorktree,
  drive,
  FACTORY_MODELS,
  type Fixture,
  fakeLaunchers,
  git,
  modelsGet,
  modelsYaml,
  openFixture,
  packets,
  recordingTransport,
  SPEC,
  WORKTREE_MODELS,
  worktreeOf,
} from './support.ts';

const EDITED_PR_REVIEWER = 'claude-edited-pr-reviewer';

describe('SPEC-046 AC3: a worktree change to models.yaml changes nothing', () => {
  let fx: Fixture;
  let first: Awaited<ReturnType<typeof drive>>;
  let second: Awaited<ReturnType<typeof drive>>;
  let calls: ReturnType<typeof fakeLaunchers>['calls'];

  beforeAll(async () => {
    fx = await openFixture({ models: modelsYaml(WORKTREE_MODELS) });
    const wt = await createWorktree(fx);
    await commitFactoryModels(fx, modelsYaml(FACTORY_MODELS));

    // The delivery is in progress: implementer and validator done, the PR published.
    const launcher = fakeLaunchers(fx);
    calls = launcher.calls;
    first = await drive(fx, [SPEC], {
      launcher: launcher.launcher,
      transport: recordingTransport(),
      maxSteps: 3,
    });

    // The spec worktree's models.yaml is then edited to name another PR reviewer. The edit is
    // hidden from git status so it does not make the checkout dirty for drive's checks.
    const status = () => git(wt, 'status', '--porcelain', '--untracked-files=all');
    const statusBefore = await status();
    const path = join(wt, 'models.yaml');
    const text = await readFile(path, 'utf8');
    const edited = text.replace(
      `pr-reviewer:\n      model: ${WORKTREE_MODELS.prReviewer}`,
      `pr-reviewer:\n      model: ${EDITED_PR_REVIEWER}`,
    );
    expect(edited).not.toBe(text);
    await writeFile(path, edited);
    await git(wt, 'update-index', '--skip-worktree', 'models.yaml');
    expect(await status()).toBe(statusBefore);
    expect(statusBefore).not.toContain('models.yaml');

    second = await drive(fx, [SPEC], {
      launcher: launcher.launcher,
      transport: recordingTransport(),
    });
  }, 60_000);

  afterAll(cleanup);

  it('AC3: the first invocation stopped in review before the pr-reviewer session', () => {
    expect(first.steps.map((step) => step.step)).toEqual(['implementer', 'validator', 'publish']);
    expect(calls.slice(0, 2).map((call) => call.role)).toEqual(['implementer', 'validator']);
  });

  it('AC3: the pr-reviewer session and packet use models get pr-reviewer of the factory checkout', async () => {
    expect(second.error, second.stderr).toBeUndefined();
    const factoryModel = await modelsGet(fx, fx.dir, 'pr-reviewer');
    expect(factoryModel).toBe(FACTORY_MODELS.prReviewer);
    const reviewer = calls.filter((call) => call.role === 'pr-reviewer');
    expect(reviewer.length).toBeGreaterThan(0);
    for (const call of reviewer) expect(call.model).toBe(factoryModel);

    const reviewerPackets = (await packets(fx)).filter((file) => file.json.role === 'pr-reviewer');
    expect(reviewerPackets.length).toBeGreaterThan(0);
    for (const file of reviewerPackets) {
      expect(file.json.model).toBe(factoryModel);
      expect(file.text).not.toContain(EDITED_PR_REVIEWER);
      expect(file.text).not.toContain(WORKTREE_MODELS.prReviewer);
    }
  });

  it('AC3: the delivery reaches merged with the edit still in the worktree', async () => {
    expect(second.exitCode, second.stderr).toBe(0);
    expect(second.steps.at(-1)?.state_after).toBe('merged');
    expect(await readFile(join(worktreeOf(fx), 'models.yaml'), 'utf8')).toContain(
      EDITED_PR_REVIEWER,
    );
  });
});
