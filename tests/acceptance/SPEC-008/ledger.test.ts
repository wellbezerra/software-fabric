import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { transition, verify } from '../../../src/ledger/index.ts';

const issue = 11;
const spec = 'SPEC-008';
const roots: string[] = [];
const ledgerFile = (root: string) => join(root, 'docs/ledger', `${spec}.jsonl`);
const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const tip = async (root: string) => {
  const lines = (await readFile(ledgerFile(root), 'utf8')).trimEnd().split('\n');
  return sha(lines.at(-1) ?? '');
};
const request = (
  prev: string | null,
  to: Parameters<typeof transition>[1]['to'],
  extra: object = {},
) => ({
  spec,
  issue,
  prev,
  to,
  ...extra,
});

async function snapshot(root: string) {
  const files: Record<string, string> = {};
  async function visit(directory: string) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (directory === root && entry.name === '.git') continue;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await visit(path);
      else files[path.slice(root.length + 1)] = (await readFile(path)).toString('hex');
    }
  }
  await visit(root);
  return files;
}

function childTransition(moduleUrl: string, root: string, payload: object) {
  return new Promise<number | null>((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        '--experimental-strip-types',
        '-e',
        'import(process.argv[1]).then(({ transition }) => { try { transition(process.argv[2], JSON.parse(process.argv[3])); process.exit(0); } catch { process.exit(1); } }).catch(() => process.exit(2))',
        moduleUrl,
        root,
        JSON.stringify(payload),
      ],
      { cwd: root, stdio: 'ignore' },
    );
    child.once('error', reject);
    child.once('close', resolve);
  });
}

async function setup(armed = true, fullExit = 0, fastExit = 0) {
  const root = await mkdtemp(join(tmpdir(), 'ledger SPEC-008 '));
  roots.push(root);
  await mkdir(join(root, 'docs/specs'), { recursive: true });
  await mkdir(join(root, 'docs/ledger'), { recursive: true });
  await writeFile(join(root, 'factory.yaml'), `armed: ${armed}\n`);
  await copyFile(
    new URL('../../../docs/specs/SPEC-008-ledger-v1.md', import.meta.url),
    join(root, 'docs/specs', `${spec}-ledger-v1.md`),
  );

  await writeFile(
    join(root, 'package.json'),
    JSON.stringify({
      name: 'acceptance-fixture',
      scripts: {
        'gate:fast': `node -e "require('fs').appendFileSync('.git/gate.marker','fast'); process.exit(${fastExit})"`,
        'gate:full': `node -e "require('fs').appendFileSync('.git/gate.marker','full'); process.exit(${fullExit})"`,
      },
    }),
  );
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['config', 'user.email', 'fixture@example.test'], { cwd: root });
  execFileSync('git', ['config', 'user.name', 'Fixture'], { cwd: root });
  execFileSync('git', ['add', 'package.json', 'docs/specs', 'factory.yaml'], { cwd: root });
  execFileSync('git', ['commit', '-qm', 'test: initialize fixture'], { cwd: root });
  return root;
}

async function toImplementing(root: string) {
  transition(root, request(null, 'draft'));
  let prev = await tip(root);
  transition(root, request(prev, 'approved', { internal: true }));
  prev = await tip(root);
  transition(root, request(prev, 'implementing'));
  return tip(root);
}

async function ready(
  root: string,
  prev: string,
  deviations: { path: string; reason: string }[] = [],
) {
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const result = {
    schema: 'result.v1',
    spec,
    role: 'implementer',
    model: 'impl',
    tool: 'test',
    head_sha: head,
    started_at: '2026-01-01T00:00:00Z',
    duration_ms: 1,
    status: 'READY',
    files: ['src/ledger/index.ts'],
    gates: [{ name: 'gate:fast', status: 'pass' }],
    deviations,
  };
  transition(root, request(prev, 'validating', { result, validatorAssignment: 'validator-1' }));
  return head;
}

async function validated(root: string, prev: string, head: string, round = 1) {
  const result = {
    schema: 'result.v1',
    spec,
    role: 'validator',
    model: 'validator',
    tool: 'test',
    head_sha: head,
    started_at: '2026-01-01T00:00:00Z',
    duration_ms: 8,
    verdict: 'VALIDATED',
    criteria: Array.from({ length: 8 }, (_, i) => ({
      id: `AC${i + 1}`,
      status: 'pass',
      duration_ms: 1,
    })),
  };
  return transition(root, request(prev, 'reviewing', { result, round }));
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('SPEC-008 acceptance', () => {
  it('AC1 hashes exact prior line bytes and verifies', async () => {
    const root = await setup();
    transition(root, request(null, 'draft'));
    const first = (await readFile(ledgerFile(root), 'utf8')).trimEnd();
    transition(root, request(sha(first), 'approved', { internal: true }));
    const lines = (await readFile(ledgerFile(root), 'utf8')).trimEnd().split('\n');
    expect(JSON.parse(lines[0] ?? '').prev).toBeNull();
    expect(JSON.parse(lines[1] ?? '').prev).toBe(sha(lines[0] ?? ''));
    expect(verify(root, spec)).toHaveLength(2);
  });

  it.each(['changed', 'broken-link', 'incomplete', 'wrong-spec'])(
    'AC2 refuses corrupt history %s without writing',
    async (corruption) => {
      const root = await setup();
      transition(root, request(null, 'draft'));
      const original = (await readFile(ledgerFile(root), 'utf8')).trimEnd();
      const obj = JSON.parse(original);
      const corrupted =
        corruption === 'changed'
          ? `${original.replace('draft', 'blocked')}\n`
          : corruption === 'broken-link'
            ? `${original}\n${JSON.stringify({ ...obj, from: 'draft', to: 'approved', prev: '0'.repeat(64) })}\n`
            : corruption === 'incomplete'
              ? `${original}\n{"schema":"ledger-event.v1","spec":`
              : `${JSON.stringify({ ...obj, spec: 'SPEC-999' })}\n`;
      await writeFile(ledgerFile(root), corrupted);
      expect(() => verify(root, spec)).toThrow();
      const before = await readFile(ledgerFile(root), 'utf8');
      expect(() => transition(root, request(null, 'draft'))).toThrow();
      expect(await readFile(ledgerFile(root), 'utf8')).toBe(before);
    },
  );

  it.each([false, 'absent', 'invalid'])(
    'AC3 disarmed configuration %s has no ledger side effect',
    async (state) => {
      const root = await setup();
      const config = join(root, 'factory.yaml');
      if (state === 'absent') await writeFile(config, '');
      if (state === false) await writeFile(config, 'armed: false\n');
      if (state === 'invalid') await writeFile(config, 'armed: yes\n');
      const before = await snapshot(root);
      expect(() => transition(root, request(null, 'draft'))).toThrow();
      await expect(readFile(ledgerFile(root), 'utf8')).rejects.toThrow();
      expect(await snapshot(root)).toEqual(before);
      await expect(readFile(join(root, '.git/gate.marker'), 'utf8')).rejects.toThrow();

      const activeRoot = await setup();
      const prev = await toImplementing(activeRoot);
      const activeConfig = join(activeRoot, 'factory.yaml');
      if (state === 'absent') await writeFile(activeConfig, '');
      if (state === false) await writeFile(activeConfig, 'armed: false\n');
      if (state === 'invalid') await writeFile(activeConfig, 'armed: yes\n');
      execFileSync('git', ['add', 'factory.yaml'], { cwd: activeRoot });
      execFileSync('git', ['commit', '-qm', 'test: disarm fixture'], { cwd: activeRoot });
      const activeBefore = await snapshot(activeRoot);
      const head = execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: activeRoot,
        encoding: 'utf8',
      }).trim();
      const result = {
        schema: 'result.v1',
        spec,
        role: 'implementer',
        model: 'impl',
        tool: 'test',
        head_sha: head,
        started_at: '2026-01-01T00:00:00Z',
        duration_ms: 1,
        status: 'READY',
        files: [],
        gates: [{ name: 'gate:fast', status: 'pass' }],
        deviations: [],
      };
      expect(() =>
        transition(
          activeRoot,
          request(prev, 'validating', { result, validatorAssignment: 'validator-1' }),
        ),
      ).toThrow();
      expect(await snapshot(activeRoot)).toEqual(activeBefore);
      await expect(readFile(join(activeRoot, '.git/gate.marker'), 'utf8')).rejects.toThrow();
    },
  );

  it('AC4 permits one competing approval and rejects merged jump', async () => {
    const root = await setup();
    transition(root, request(null, 'draft'));
    const prev = await tip(root);
    const moduleUrl = new URL('../../../src/ledger/index.ts', import.meta.url).href;
    const approvals = await Promise.all(
      [1, 2].map(() =>
        childTransition(moduleUrl, root, request(prev, 'approved', { internal: true })),
      ),
    );
    expect(approvals.filter((status) => status === 0)).toHaveLength(1);
    expect(approvals.filter((status) => status === 1)).toHaveLength(1);
    const current = await tip(root);
    expect(() => transition(root, request(current, 'merged', { internal: true }))).toThrow();
    expect(verify(root, spec)).toHaveLength(2);
  });

  it('AC5 records the tested SHA and failing fast gate result as blocked', async () => {
    const root = await setup(true, 0, 1);
    const prev = await toImplementing(root);
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
    const result = {
      schema: 'result.v1',
      spec,
      role: 'implementer',
      model: 'impl',
      tool: 'test',
      head_sha: head,
      started_at: '2026-01-01T00:00:00Z',
      duration_ms: 1,
      status: 'READY',
      files: [],
      gates: [{ name: 'gate:fast', status: 'pass' }],
      deviations: [],
    };
    transition(root, request(prev, 'validating', { result, validatorAssignment: 'validator-1' }));
    const events = verify(root, spec);
    expect(events.at(-1)).toMatchObject({
      to: 'blocked',
      sha: head,
      gate: 'gate:fast',
      exit_code: 1,
    });
    expect(events.some((event) => event.to === 'reviewing')).toBe(false);
  });

  it('AC6 persists deviations and passing fast evidence at validating entry', async () => {
    const root = await setup();
    const prev = await toImplementing(root);
    const deviations = [{ path: 'README.md', reason: 'Clarified setup' }];
    const head = await ready(root, prev, deviations);
    const lines = (await readFile(ledgerFile(root), 'utf8')).trimEnd().split('\n');
    const event = JSON.parse(lines.at(-1) ?? '');
    expect(event).toMatchObject({
      to: 'validating',
      sha: head,
      gate: 'gate:fast',
      exit_code: 0,
      deviations,
    });
    const validationTip = await tip(root);
    const reviewed = await validated(root, validationTip, head);
    expect(reviewed).toMatchObject({ to: 'reviewing', sha: head });
  });

  it.each(['implementation', 'test'] as const)(
    'AC7/AC8 requires the matching %s correction and next round',
    async (failure) => {
      const root = await setup(true, 1);
      let prev = await toImplementing(root);
      await ready(root, prev);
      prev = await tip(root);
      const blocked = transition(root, request(prev, 'reviewing', { failure }));
      expect(blocked).toMatchObject({
        to: 'blocked',
        round: 1,
        failure,
        gate: 'gate:full',
        exit_code: 1,
      });
      prev = await tip(root);
      expect(() => transition(root, request(prev, 'reviewing'))).toThrow();
      if (failure === 'implementation') {
        transition(root, request(prev, 'implementing'));
        await writeFile(
          join(root, 'package.json'),
          JSON.stringify({
            name: 'fixture',
            scripts: {
              'gate:fast': 'node -e "process.exit(0)"',
              'gate:full': 'node -e "process.exit(0)"',
            },
          }),
        );
        execFileSync('git', ['add', 'package.json'], { cwd: root });
        execFileSync('git', ['commit', '-qm', 'fix: implementation'], { cwd: root });
        prev = await tip(root);
        await ready(root, prev);
      } else {
        await writeFile(
          join(root, 'package.json'),
          JSON.stringify({
            name: 'fixture',
            scripts: {
              'gate:fast': 'node -e "process.exit(0)"',
              'gate:full': 'node -e "process.exit(0)"',
            },
          }),
        );
        execFileSync('git', ['add', 'package.json'], { cwd: root });
        execFileSync('git', ['commit', '-qm', 'test: correction'], { cwd: root });
        expect(() =>
          transition(root, request(prev, 'validating', { validatorAssignment: 'validator-1' })),
        ).toThrow();
        transition(root, request(prev, 'validating', { validatorAssignment: 'validator-2' }));
      }
      const current = await tip(root);
      expect(() => transition(root, request(current, 'reviewing', { round: 1 }))).toThrow();
      const validationHead = execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: root,
        encoding: 'utf8',
      }).trim();
      const roundTwo = await validated(root, current, validationHead, 2);
      expect(roundTwo).toMatchObject({
        to: 'reviewing',
        round: 2,
        sha: validationHead,
        exit_code: 0,
      });
    },
  );

  it('AC8 reviews only a complete passing round for the validated SHA', async () => {
    const root = await setup();
    let prev = await toImplementing(root);
    const head = await ready(root, prev);
    prev = await tip(root);
    const result = {
      schema: 'result.v1',
      spec,
      role: 'validator',
      model: 'validator',
      tool: 'test',
      head_sha: head,
      started_at: '2026-01-01T00:00:00Z',
      duration_ms: 8,
      verdict: 'VALIDATED',
      criteria: Array.from({ length: 8 }, (_, i) => ({
        id: `AC${i + 1}`,
        status: 'pass',
        duration_ms: 1,
      })),
    };
    expect(() =>
      transition(
        root,
        request(prev, 'reviewing', { result: { ...result, head_sha: 'e'.repeat(40) } }),
      ),
    ).toThrow();
    const incomplete = transition(
      root,
      request(prev, 'reviewing', {
        result: { ...result, criteria: result.criteria.slice(1) },
        round: 1,
      }),
    );
    expect(incomplete).toMatchObject({ to: 'blocked', round: 1 });

    const staleRoot = await setup();
    let staleTip = await toImplementing(staleRoot);
    const validatedSha = await ready(staleRoot, staleTip);
    staleTip = await tip(staleRoot);
    await validated(staleRoot, staleTip, validatedSha);
    staleTip = await tip(staleRoot);
    execFileSync('git', ['commit', '--allow-empty', '-qm', 'test: move delivery head'], {
      cwd: staleRoot,
    });
    const changedHead = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: staleRoot,
      encoding: 'utf8',
    }).trim();
    const approval = {
      schema: 'result.v1',
      spec,
      role: 'pr-reviewer',
      model: 'reviewer',
      tool: 'test',
      head_sha: changedHead,
      started_at: '2026-01-01T00:00:00Z',
      duration_ms: 1,
      verdict: 'APPROVED',
      findings: [],
      pr: 1,
    };
    expect(() =>
      transition(staleRoot, request(staleTip, 'awaiting_merge', { result: approval })),
    ).toThrow();
  });
});
