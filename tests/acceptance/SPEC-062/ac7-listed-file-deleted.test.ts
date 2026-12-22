import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CONFLICT_FILE,
  cleanup,
  drive,
  git,
  head,
  readyBody,
  recordedUpdate,
  SPEC,
  SUBJECT,
  sessions,
  statusOutsideCheckpoints,
  type UpdateCtx,
} from './support.ts';

describe('SPEC-062 AC7: a listed file can be deleted', () => {
  afterAll(cleanup);

  let ctx: UpdateCtx;
  let committed: string | undefined;
  let leftOnDisk = false;
  let result: Awaited<ReturnType<typeof drive>>;

  beforeAll(async () => {
    ctx = await recordedUpdate();
    const launched = sessions(ctx.fx, {
      update: async (wt, packet) => {
        const files = packet.update?.files ?? [];
        await git(wt, 'rm', '-q', '--cached', ...files);
        await git(wt, 'commit', '-qm', SUBJECT);
        committed = await head(wt);
        leftOnDisk = existsSync(join(wt, CONFLICT_FILE));
        return readyBody(files);
      },
    });
    result = await drive(ctx.fx, [SPEC], {
      launcher: launched.launcher,
      transport: ctx.tracker.transport,
      maxSteps: 1,
    });
  }, 180_000);

  it('AC7: the session left the deleted file on disk', () => {
    expect(committed).toBeDefined();
    expect(leftOnDisk).toBe(true);
  });

  it('AC7: the spec reaches reviewing', () => {
    expect(
      result.steps.map((s) => s.step),
      `${result.stderr}\n${result.error ?? ''}`,
    ).toEqual(['implementer']);
    expect(result.steps.at(-1)?.state_after).toBe('reviewing');
  });

  it('AC7: HEAD is the delivery and its tree does not have the file', async () => {
    expect(await head(ctx.wt)).toBe(committed);
    const tree = (await git(ctx.wt, 'ls-tree', '-r', '--name-only', 'HEAD')).split('\n');
    expect(tree).not.toContain(CONFLICT_FILE);
  });

  it('AC7: the checkout is clean without the file', async () => {
    expect(await statusOutsideCheckpoints(ctx.wt)).toBe('');
    expect(existsSync(join(ctx.wt, CONFLICT_FILE))).toBe(false);
  });
});
