import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  acceptanceEvidence,
  type CliOut,
  cleanup,
  cli,
  commit,
  exec,
  fixture,
  gateLog,
  ledgerEvents,
  nextPacket,
  type Packet,
  readyFixture,
  submit,
  VALIDATED,
  writeResult,
} from './support.ts';

afterAll(cleanup);

describe('SPEC-009 workflow commands', () => {
  describe('AC6 acceptance-only delivery', () => {
    let readyCode = -1;
    let validation: CliOut;
    let gates = '';
    let last: Packet | undefined;

    beforeAll(async () => {
      const { root, validator, readyCode: ready } = await readyFixture();
      readyCode = ready;
      await acceptanceEvidence(root);
      await writeResult(root, validator, VALIDATED);
      validation = await submit(root, [], { GATE_EXIT: '1' });
      gates = await gateLog(root);
      last = (await ledgerEvents(root)).at(-1);
    }, 60_000);

    it('AC6 accepts the ready implementation submission', () => {
      expect(readyCode).toBe(0);
    }, 10_000);

    it('AC6 accepts acceptance-only descendant commits', () => {
      expect(validation.code).toBe(1);
      expect(gates).toContain('full');
    }, 10_000);

    it('AC6 records failed full gates', () => {
      expect(last).toMatchObject({ to: 'blocked', gate: 'gate:full', exit_code: 1, round: 1 });
    }, 10_000);
  });

  describe('AC6 mixed commits', () => {
    let readyCode = -1;
    let submitted: CliOut;
    let gates = '';

    beforeAll(async () => {
      const { root, validator, readyCode: ready } = await readyFixture();
      readyCode = ready;
      await mkdir(path.join(root, 'tests/acceptance/SPEC-009'), { recursive: true });
      await writeFile(
        path.join(root, 'tests/acceptance/SPEC-009/evidence.test.ts'),
        'export {};\n',
      );
      await writeFile(path.join(root, 'outside.txt'), 'mixed\n');
      await commit(root, 'test(spec-009): mixed delivery', [
        'tests/acceptance/SPEC-009/evidence.test.ts',
        'outside.txt',
      ]);
      await writeResult(root, validator, VALIDATED);
      submitted = await submit(root);
      gates = await gateLog(root);
    }, 60_000);

    it('AC6 accepts the ready implementation submission before the mixed commit', () => {
      expect(readyCode).toBe(0);
    }, 10_000);

    it('AC6 rejects mixed commits', () => {
      expect(submitted.code).toBe(1);
    }, 10_000);

    it('AC6 runs no gate after a mixed commit is rejected', () => {
      expect(gates).toBe('fast\n');
    }, 10_000);
  });

  describe.each([
    ['APPROVED', 'awaiting_merge', false],
    ['CHANGES_REQUESTED', 'implementing', false],
    ['APPROVED', 'reviewing', true],
  ] as const)('AC7 routes %s to %s and enforces the validated HEAD', (verdict, state, stale) => {
    let readyCode = -1;
    let validatedCode = -1;
    let reviewer: Packet = {};
    let reviewCode = -1;
    let statusStdout = '';
    let last: Packet | undefined;
    let testedSha = '';

    beforeAll(async () => {
      const { root, readyCode: ready, validator } = await readyFixture();
      readyCode = ready;
      await acceptanceEvidence(root);
      testedSha = (await exec('git', ['rev-parse', 'HEAD'], { cwd: root })).stdout.trim();
      await writeResult(root, validator, VALIDATED);
      validatedCode = (await submit(root)).code;
      reviewer = await nextPacket(root);
      await writeResult(root, reviewer, {
        verdict,
        findings:
          verdict === 'APPROVED'
            ? []
            : [{ file: 'README.md', line: 1, severity: 'minor', problem: 'clarify' }],
        pr: 1,
      });
      if (stale) {
        await writeFile(path.join(root, 'changed.txt'), 'changed\n');
        await commit(root, 'chore(spec-009): change tested head', ['changed.txt']);
      }
      reviewCode = (await submit(root)).code;
      if (!stale) {
        statusStdout = (await cli(root, ['status', 'SPEC-009'])).stdout;
        last = (await ledgerEvents(root)).at(-1);
      }
    }, 60_000);

    it('AC7 accepts the ready implementation and the validated HEAD', () => {
      expect(readyCode).toBe(0);
      expect(validatedCode).toBe(0);
      expect(reviewer).toMatchObject({ role: 'pr-reviewer', writes: [] });
    }, 10_000);

    if (stale) {
      it('AC7 refuses a review once the tested HEAD has changed', () => {
        expect(reviewCode).toBe(1);
      }, 10_000);
    } else {
      it('AC7 routes the review verdict to the expected state', () => {
        expect(reviewCode).toBe(0);
        expect(JSON.parse(statusStdout)).toMatchObject({ state });
      }, 10_000);

      if (verdict === 'APPROVED') {
        it('AC7 records the validated SHA when the review is approved', () => {
          expect(last).toMatchObject({ to: 'awaiting_merge', sha: testedSha });
        }, 10_000);
      }
    }
  });

  it('AC8 treats a missing specs directory as empty and reports ENOTDIR with exit 2', async () => {
    const missing = await fixture();
    await rm(path.join(missing, 'docs/specs'), { recursive: true, force: true });
    expect(await cli(missing, ['check'])).toMatchObject({ code: 0 });
    const regular = await fixture();
    await rm(path.join(regular, 'docs/specs'), { recursive: true, force: true });
    await writeFile(path.join(regular, 'docs/specs'), 'file\n');
    const result = await cli(regular, ['check']);
    expect(result.code).toBe(2);
    expect(`${result.stdout}\n${result.stderr}`).toContain('docs/specs');
  }, 10_000);
});
