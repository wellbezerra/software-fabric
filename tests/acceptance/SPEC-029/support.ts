import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect } from 'vitest';
import type { Fixture } from '../SPEC-018/support.ts';
// Reused harness (SPEC-018): fixtures, signed approval, fake sessions, fake GitHub transport, drive.
import {
  approve,
  cleanup,
  cliAt,
  DRAFT,
  drive,
  fakeLaunchers,
  fixture,
  git,
  LEDGER,
  ledgerBytes,
  MODELS_YAML,
  recordingTransport,
  SPEC,
  worktreeOf,
} from '../SPEC-018/support.ts';

export type { Fixture };
export {
  cleanup,
  drive,
  fakeLaunchers,
  LEDGER,
  ledgerBytes,
  MODELS_YAML,
  recordingTransport,
  SPEC,
  worktreeOf,
};

/** Dummy value; no real token is used anywhere in this suite. */
export const TOKEN = 'launcher-supplied-value-123';

/**
 * The fixture's fast and full gates exit with GATE_EXIT (default 0) and log to .factory/gates.log.
 * The change is committed before approval, so the approved spec digest is unaffected.
 */
const GATE = [
  "import { appendFileSync, mkdirSync } from 'node:fs';",
  "mkdirSync('.factory', { recursive: true });",
  "appendFileSync('.factory/gates.log', process.argv[2] + '\\n');",
  'process.exit(Number(process.env.GATE_EXIT ?? 0));',
  '',
].join('\n');

/** An approved fixture whose gates follow GATE_EXIT. Budget and models options pass through. */
export async function openFixture(
  options: { budget?: string; models?: string } = {},
): Promise<Fixture> {
  const fx = await fixture(options);
  await writeFile(join(fx.dir, 'gate.js'), GATE);
  await git(fx.dir, 'add', 'gate.js');
  await git(fx.dir, 'commit', '-qm', 'test: gate exit follows GATE_EXIT');
  await approve(fx);
  return fx;
}

export function run(
  fx: Fixture,
  args: string[],
  env: Record<string, string> = {},
  root: string = fx.dir,
) {
  return cliAt(root, { ...fx.env, ...env }, args);
}

export interface Packet {
  schema: string;
  spec: string;
  issue: number;
  role: string;
  rail: string;
  model: string;
  base_sha: string;
  reads: string[];
  writes: string[];
  result_path: string;
  recover?: string;
}

export async function nextPacket(fx: Fixture, args: string[] = [], root: string = fx.dir) {
  const out = await run(fx, ['next', SPEC, ...args], {}, root);
  const packet = out.code === 0 ? (JSON.parse(out.stdout) as Packet) : undefined;
  return { ...out, packet };
}

export function submit(
  fx: Fixture,
  args: string[] = [],
  env: Record<string, string> = {},
  root: string = fx.dir,
) {
  return run(fx, ['submit', SPEC, ...args], env, root);
}

export async function head(root: string): Promise<string> {
  return git(root, 'rev-parse', 'HEAD');
}

export interface LedgerEvent {
  [key: string]: unknown;
  from?: string | null;
  to?: string;
  failure?: string;
  round?: number;
  sha?: string;
  gate?: string;
  exit_code?: number;
  validatorAssignment?: string;
  deviations?: unknown[];
}

/** Parsed events of the spec ledger under a checkout (docs/contracts.md: one event per line). */
export async function events(root: string): Promise<LedgerEvent[]> {
  const text = (await ledgerBytes(root)).toString('utf8').trim();
  return text === '' ? [] : text.split('\n').map((line) => JSON.parse(line) as LedgerEvent);
}

export function latestRound(list: LedgerEvent[]): number {
  return list.reduce(
    (max, event) => (typeof event.round === 'number' ? Math.max(max, event.round) : max),
    0,
  );
}

async function criteriaIds(root: string): Promise<string[]> {
  const text = await readFile(join(root, DRAFT), 'utf8');
  const ids = [...text.matchAll(/^### (AC\d+):/gm)].map((match) => match[1] as string);
  expect(ids.length).toBeGreaterThan(0);
  return ids;
}

/** A validator VALIDATED body covering the spec's own criteria, each passing. */
export async function validatedBody(root: string): Promise<Record<string, unknown>> {
  const ids = await criteriaIds(root);
  return {
    verdict: 'VALIDATED',
    criteria: ids.map((id) => ({ id, status: 'pass', duration_ms: 1 })),
  };
}

/** A validator REJECTED body: the first criterion fails with evidence, the others pass. */
export async function rejectedBody(root: string): Promise<Record<string, unknown>> {
  const ids = await criteriaIds(root);
  return {
    verdict: 'REJECTED',
    criteria: ids.map((id, index) =>
      index === 0
        ? {
            id,
            status: 'fail',
            duration_ms: 1,
            evidence: { command: 'node gate.js full', exit_code: 1, output: 'fail' },
          }
        : { id, status: 'pass', duration_ms: 1 },
    ),
  };
}

/** An implementer READY body with a passing fast gate and no deviations. */
export const readyBody: Record<string, unknown> = {
  status: 'READY',
  files: [],
  gates: [{ name: 'gate:fast', status: 'pass' }],
  deviations: [],
};

/** Writes a result.v1 at the packet's result_path, bound to the checkout HEAD. */
export async function writeResult(
  root: string,
  packet: Packet,
  body: Record<string, unknown>,
): Promise<void> {
  const path = join(root, packet.result_path);
  await mkdir(dirname(path), { recursive: true });
  const result = {
    schema: 'result.v1',
    spec: SPEC,
    role: packet.role,
    model: packet.model,
    tool: 'acceptance fixture',
    head_sha: await head(root),
    started_at: new Date().toISOString(),
    duration_ms: 1,
    ...body,
  };
  await writeFile(path, JSON.stringify(result));
}

/** Writes the files and commits exactly them. */
export async function commitFiles(
  root: string,
  files: Record<string, string>,
  message: string,
): Promise<void> {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
  }
  await git(root, 'add', ...Object.keys(files));
  await git(root, 'commit', '-qm', message);
}

/** Implementer round: next, READY result, submit (fast gate passes). Returns the packet. */
export async function implementerReady(fx: Fixture): Promise<Packet> {
  const issued = await nextPacket(fx);
  expect(issued.code, issued.stderr).toBe(0);
  await writeResult(fx.dir, issued.packet as Packet, readyBody);
  const submitted = await submit(fx);
  expect(submitted.code, submitted.stderr).toBe(0);
  return issued.packet as Packet;
}

/** Implementer round whose fast gate fails: blocked from implementing (no class). */
export async function implementerBlockedByGate(fx: Fixture): Promise<void> {
  const issued = await nextPacket(fx);
  expect(issued.code, issued.stderr).toBe(0);
  await writeResult(fx.dir, issued.packet as Packet, readyBody);
  const submitted = await submit(fx, [], { GATE_EXIT: '1' });
  expect(submitted.code).toBe(1);
  expect((await events(fx.dir)).at(-1)).toMatchObject({
    from: 'implementing',
    to: 'blocked',
    gate: 'gate:fast',
    exit_code: 1,
  });
}

/**
 * A spec blocked from validating by a REJECTED validation (default rail, claude: the validator
 * model is haiku). Extra submit options classify it, for example ['--failure', 'test'].
 */
export async function blockedByValidation(
  fx: Fixture,
  submitOptions: string[] = [],
): Promise<void> {
  await implementerReady(fx);
  const issued = await nextPacket(fx);
  expect(issued.code, issued.stderr).toBe(0);
  await commitFiles(
    fx.dir,
    { [`tests/acceptance/${SPEC}/round-one.test.ts`]: '// round one\n' },
    `test(${SPEC}): round one acceptance`,
  );
  await writeResult(fx.dir, issued.packet as Packet, await rejectedBody(fx.dir));
  const submitted = await submit(fx, submitOptions);
  expect(submitted.code, submitted.stderr).toBe(1);
  expect((await events(fx.dir)).at(-1)).toMatchObject({ from: 'validating', to: 'blocked' });
}

/** The ledger bytes of a checkout, for "the ledger is unchanged" checks. */
export async function snapshot(root: string): Promise<Buffer> {
  return ledgerBytes(root);
}
