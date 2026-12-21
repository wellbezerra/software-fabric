import type { Dirent } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect } from 'vitest';
// Reused harness (SPEC-033 -> SPEC-029 -> SPEC-018): isolated repositories, signed approval,
// fake sessions, fake GitHub transport and an in-process drive.
import { BRANCH, cliAt, git, LEDGER, ledgerBytes, WORKTREE } from '../SPEC-018/support.ts';
import { type Fixture, SPEC, worktreeOf } from '../SPEC-033/support.ts';

export * from '../SPEC-033/support.ts';
export { BRANCH, cliAt, git, LEDGER, WORKTREE };

/** The Claude rail models of one checkout (schemas/models.v1.json). Names are dummies. */
export interface ClaudeModels {
  implementer: string;
  validator: string;
  prReviewer: string;
  large: string;
}

/** A models.v1 file whose claude rail carries the given models; the openai rail is fixed. */
export function modelsYaml(claude: ClaudeModels, openai = OPENAI): string {
  return `schema: models.v1
default_rail: claude
rails:
  claude:
    planner:
      model: claude-planner-fixture
    implementer:
      model: ${claude.implementer}
    validator:
      model: ${claude.validator}
    reviewer:
      model: claude-reviewer-fixture
    pr-reviewer:
      model: ${claude.prReviewer}
    tiers:
      small: claude-small-fixture
      mid: claude-mid-fixture
      large: ${claude.large}
  openai:
    planner:
      model: ${openai.implementer}
    implementer:
      model: ${openai.implementer}
    validator:
      model: ${openai.validator}
    reviewer:
      model: ${openai.validator}
    pr-reviewer:
      model: ${openai.prReviewer}
    tiers:
      small: ${openai.validator}
      mid: ${openai.implementer}
      large: ${openai.large}
tasks:
  search: small
  inventory: small
  implementation: mid
  tests: mid
  review: mid
  architecture: large
  synthesis: large
  decision: large
`;
}

export const OPENAI: ClaudeModels = {
  implementer: 'gpt-fixture-sol',
  validator: 'gpt-fixture-luna',
  prReviewer: 'gpt-fixture-luna',
  large: 'gpt-fixture-sol',
};

/** Models committed on the spec branch (the spec worktree's models.yaml). */
export const WORKTREE_MODELS: ClaudeModels = {
  implementer: 'claude-worktree-implementer',
  validator: 'claude-worktree-validator',
  prReviewer: 'claude-worktree-pr-reviewer',
  large: 'claude-worktree-large',
};

/** Models of the factory checkout, where drive runs. Each differs from the worktree's. */
export const FACTORY_MODELS: ClaudeModels = {
  implementer: 'claude-factory-implementer',
  validator: 'claude-factory-validator',
  prReviewer: 'claude-factory-pr-reviewer',
  large: 'claude-factory-large',
};

/**
 * Creates the spec checkout drive uses (docs/drive.md: `.factory/worktrees/SPEC-NNN` on
 * `spec/NNN-<slug>`, from the main HEAD, with the verified ledger copied) before drive runs, so
 * the spec worktree keeps the models.yaml committed at that point.
 */
export async function createWorktree(fx: Fixture): Promise<string> {
  await git(fx.dir, 'worktree', 'add', '-q', '-b', BRANCH, WORKTREE, 'HEAD');
  const wt = worktreeOf(fx);
  await mkdir(dirname(join(wt, LEDGER)), { recursive: true });
  await copyFile(join(fx.dir, LEDGER), join(wt, LEDGER));
  return wt;
}

/** Commits new models.yaml bytes on develop in the factory checkout (develop moves ahead). */
export async function commitFactoryModels(fx: Fixture, yaml: string): Promise<void> {
  await writeFile(join(fx.dir, 'models.yaml'), yaml);
  await git(fx.dir, 'add', 'models.yaml');
  await git(fx.dir, 'commit', '-qm', 'chore: factory models move ahead');
}

/** `factory models get <role> [--rail <rail>]` in the given checkout. */
export async function modelsGet(fx: Fixture, root: string, role: string, rail?: string) {
  const args = ['models', 'get', role, ...(rail ? ['--rail', rail] : [])];
  const out = await cliAt(root, fx.env, args);
  expect(out.code, out.stderr).toBe(0);
  return out.stdout.trim();
}

async function walk(dir: string): Promise<string[]> {
  const found: string[] = [];
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [] as Dirent[]);
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...(await walk(path)));
    else found.push(path);
  }
  return found.sort();
}

export interface FactoryFile {
  path: string;
  text: string;
  json: Record<string, unknown>;
}

async function jsonFiles(dirs: string[]): Promise<FactoryFile[]> {
  const out: FactoryFile[] = [];
  for (const dir of dirs) {
    for (const path of await walk(dir)) {
      if (!path.endsWith('.json')) continue;
      const text = await readFile(path, 'utf8');
      out.push({ path, text, json: JSON.parse(text) as Record<string, unknown> });
    }
  }
  return out;
}

/** Every packet file in the main checkout and the spec worktree. */
export function packets(fx: Fixture): Promise<FactoryFile[]> {
  return jsonFiles([join(fx.dir, '.factory/packets'), join(worktreeOf(fx), '.factory/packets')]);
}

/** Every run record (docs/run.md: .factory/runs/SPEC-NNN/<run>.json) in both checkouts. */
export function runRecords(fx: Fixture): Promise<FactoryFile[]> {
  return jsonFiles([
    join(fx.dir, '.factory/runs', SPEC),
    join(worktreeOf(fx), '.factory/runs', SPEC),
  ]);
}

/** Both ledgers, for "nothing written" checks. */
export async function ledgers(fx: Fixture): Promise<[Buffer, Buffer]> {
  return [await ledgerBytes(fx.dir), await ledgerBytes(worktreeOf(fx))];
}

/** The paths a diagnostic may use for the factory checkout's models.yaml. */
export async function factoryModelsPaths(fx: Fixture): Promise<string[]> {
  return [...new Set([join(fx.dir, 'models.yaml'), join(await realpath(fx.dir), 'models.yaml')])];
}
