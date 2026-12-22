import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { expect } from 'vitest';
// Reused harness (SPEC-048 and the files it re-exports): acceptance code, not the implementation.
import {
  CONFLICT_FILE,
  type Context,
  conflictingDevelop,
  DEVELOP_ONLY,
  git,
  head,
  type Packet,
  readyBody,
  recordUpdate,
  reviewingFixture,
  SPEC,
  statusOutsideCheckpoints,
  writeFiles,
} from '../SPEC-048/support.ts';

export * from '../SPEC-048/support.ts';

/** The subject the update prompt asks for (spec: Task). */
export const SUBJECT = `chore(${SPEC}): merge develop into the spec branch`;
/** The subject prefix the factory requires of an update delivery. */
export const SUBJECT_PREFIX = `chore(${SPEC}): merge develop`;
/** An untracked file git does not ignore. */
export const STRAY = 'stray-notes.txt';

export interface UpdateCtx extends Context {
  develop: string;
  base: string;
}

/** A spec in `implementing` with a recorded update for a conflicting develop D. */
export async function recordedUpdate(): Promise<UpdateCtx> {
  const ctx = await reviewingFixture();
  const develop = await conflictingDevelop(ctx.fx);
  await ctx.tracker.setDevelop(develop);
  await recordUpdate(ctx);
  ctx.tracker.reset();
  return { ...ctx, develop, base: await head(ctx.wt) };
}

/** Whether a merge is in progress in the checkout. */
export async function merging(wt: string): Promise<string | null> {
  try {
    return await git(wt, 'rev-parse', '-q', '--verify', 'MERGE_HEAD');
  } catch {
    return null;
  }
}

/** The git state and files a session sees when it starts. */
export async function launchState(wt: string, develop: string) {
  const unmerged = [
    ...new Set(
      (await git(wt, 'ls-files', '-u'))
        .split('\n')
        .filter((line) => line.trim() !== '')
        .map((line) => line.split('\t')[1] as string),
    ),
  ].sort();
  const developOnlyIndex = await git(wt, 'ls-files', '--stage', '--', DEVELOP_ONLY);
  return {
    head: await head(wt),
    mergeHead: await merging(wt),
    unmerged,
    developOnlyIndex,
    developOnlyBlob: await git(wt, 'rev-parse', `${develop}:${DEVELOP_ONLY}`),
    developOnlyDisk: await readFile(join(wt, DEVELOP_ONLY), 'utf8').catch(() => null),
    conflictText: await readFile(join(wt, CONFLICT_FILE), 'utf8').catch(() => null),
    strayExists: existsSync(join(wt, STRAY)),
  };
}

/** Resolves every listed file, adds them, and optionally commits with the given subject. */
export async function resolveListed(
  wt: string,
  packet: Packet,
  options: { commit?: string | false } = {},
): Promise<string[]> {
  const files = packet.update?.files ?? [];
  await writeFiles(wt, Object.fromEntries(files.map((file) => [file, `resolved ${file}\n`])));
  await git(wt, 'add', ...files);
  if (options.commit !== false) await git(wt, 'commit', '-qm', options.commit ?? SUBJECT);
  return files;
}

/** The AC2 session: write the listed files, `git add` them, commit with the prompt's subject. */
export async function goodUpdate(wt: string, packet: Packet): Promise<Record<string, unknown>> {
  return readyBody(await resolveListed(wt, packet));
}

/** The settings files written for this session (`.factory/runs/SPEC-NNN/<tip>-*.settings.json`). */
export async function settingsFiles(wt: string, packet: Packet): Promise<unknown[]> {
  const tip = basename(packet.result_path, '.json');
  const dir = join(wt, '.factory/runs', SPEC);
  const names = (await readdir(dir).catch(() => [] as string[])).filter(
    (name) => name.startsWith(`${tip}-`) && name.endsWith('.settings.json'),
  );
  return Promise.all(
    names.map(async (name) => JSON.parse(await readFile(join(dir, name), 'utf8')) as unknown),
  );
}

/** AC4's checkout: clean at base_sha with no merge in progress. */
export async function expectCleanAtBase(ctx: UpdateCtx): Promise<void> {
  expect(await head(ctx.wt)).toBe(ctx.base);
  expect(await merging(ctx.wt)).toBeNull();
  expect(await statusOutsideCheckpoints(ctx.wt)).toBe('');
}
