import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  approve,
  BAD_BINDINGS,
  type CliOut,
  cleanup,
  cli,
  commit,
  createDraft,
  exec,
  fixture,
  gateLog,
  ledgerEvents,
  newSpec,
  nextPacket,
  type Packet,
  READY,
  submit,
  writeResult,
} from './support.ts';

afterAll(cleanup);

describe('SPEC-009 workflow commands', () => {
  it('AC1 creates one checkable draft and refuses a duplicate ID without overwriting', async () => {
    const root = await fixture();
    expect((await newSpec(root, 'SPEC-009', 'first', 12)).code).toBe(0);
    const target = path.join(root, 'docs/specs/SPEC-009-first.md');
    const original = await readFile(target, 'utf8');
    expect((await newSpec(root, 'SPEC-009', 'second', 12)).code).toBe(1);
    expect(await readFile(target, 'utf8')).toBe(original);
    expect(await cli(root, ['check', 'docs/specs/SPEC-009-first.md'])).toMatchObject({ code: 0 });
    expect(await ledgerEvents(root)).toHaveLength(1);
  }, 10_000);

  describe('AC2 disarmed status and refused mutations', () => {
    let status: CliOut;
    let refused: CliOut[] = [];
    let treeBefore = '';
    let treeAfter = '';
    let corrupted: CliOut;

    beforeAll(async () => {
      const root = await fixture(true);
      await createDraft(root);
      await writeFile(path.join(root, 'factory.yaml'), 'armed: false\n');
      treeBefore = (await exec('git', ['status', '--porcelain'], { cwd: root })).stdout;
      status = await cli(root, ['status', 'SPEC-009']);
      refused = [
        await newSpec(root, 'SPEC-010', 'other', 13),
        await cli(root, ['next', 'SPEC-009']),
        await submit(root),
      ];
      treeAfter = (await exec('git', ['status', '--porcelain'], { cwd: root })).stdout;
      const ledger = path.join(root, 'docs/ledger/SPEC-009.jsonl');
      await writeFile(ledger, `${await readFile(ledger, 'utf8')}broken\n`);
      corrupted = await cli(root, ['status', 'SPEC-009']);
    }, 60_000);

    it('AC2 reports verified status while disarmed', () => {
      expect(status.code).toBe(0);
      expect(JSON.parse(status.stdout)).toMatchObject({
        spec: 'SPEC-009',
        issue: 12,
        state: 'draft',
        armed: false,
      });
    }, 10_000);

    it('AC2 refuses mutations without gate or tree writes', () => {
      expect(refused.map((out) => out.code)).toEqual([1, 1, 1]);
      expect(treeAfter).toBe(treeBefore);
    }, 10_000);

    it('AC2 reports status as an error once the ledger is corrupted', () => {
      expect(corrupted.code).toBe(1);
    }, 10_000);
  });

  describe('AC3 draft refusal and OpenAI assignment reuse', () => {
    let draftNext: CliOut;
    let packet: Packet;
    let repeated: Packet;
    let model: string | undefined;
    let ledgerCount = 0;

    beforeAll(async () => {
      const root = await fixture();
      await createDraft(root);
      draftNext = await cli(root, ['next', 'SPEC-009', '--rail', 'openai']);
      await approve(root);
      packet = await nextPacket(root);
      repeated = await nextPacket(root);
      const config = await readFile(path.join(root, 'models.yaml'), 'utf8');
      model = config.match(/openai:[\s\S]*?implementer:\s*\n\s*model:\s*([^\n]+)/)?.[1]?.trim();
      ledgerCount = (await ledgerEvents(root)).length;
    }, 60_000);

    it('AC3 refuses draft assignment before approval', () => {
      expect(draftNext.code).toBe(1);
    }, 10_000);

    it('AC3 reuses the same OpenAI implementer assignment after approval', () => {
      expect(repeated).toEqual(packet);
    }, 10_000);

    it('AC3 assigns the OpenAI implementer packet with its paths', () => {
      expect(packet).toMatchObject({
        schema: 'packet.v1',
        spec: 'SPEC-009',
        issue: 12,
        role: 'implementer',
        rail: 'openai',
        model,
      });
      expect(packet.base_sha).toMatch(/^[0-9a-f]{40}$/);
      expect(packet.result_path).toEqual(expect.stringMatching(/^\.factory\/results\/SPEC-009\//));
      expect(packet.writes).toContain('src/workflow/**');
    }, 10_000);

    it('AC3 records the draft, approval and one assignment in the ledger', () => {
      expect(ledgerCount).toBe(3);
    }, 10_000);
  });

  describe('AC4 submit rejects bad bindings, undeclared paths and replay', () => {
    const bindings: { field: string; code: number; ledgerUnchanged: boolean; gates: string }[] = [];
    let malformed: CliOut;
    let undeclared: CliOut;
    let gatesAfterUndeclared = '';
    let declared: CliOut;
    let gatesAfterDeclared = '';
    let replay: CliOut;
    let gatesAfterReplay = '';

    beforeAll(async () => {
      const root = await fixture();
      await approve(root);
      const packet = await nextPacket(root);
      const ledgerPath = path.join(root, 'docs/ledger/SPEC-009.jsonl');
      for (const [field, bad] of BAD_BINDINGS) {
        await writeResult(root, packet, { ...READY, [field]: bad });
        const before = await readFile(ledgerPath, 'utf8');
        const out = await submit(root);
        bindings.push({
          field,
          code: out.code,
          ledgerUnchanged: (await readFile(ledgerPath, 'utf8')) === before,
          gates: await gateLog(root),
        });
      }
      const malformedPath = String(packet.result_path);
      await writeFile(path.join(root, malformedPath), '{');
      malformed = await submit(root);
      await writeFile(path.join(root, 'outside.txt'), 'outside\n');
      await commit(root, 'feat(spec-009): add undeclared file', ['outside.txt']);
      await writeResult(root, packet, READY);
      undeclared = await submit(root);
      gatesAfterUndeclared = await gateLog(root);
      await writeResult(root, packet, {
        ...READY,
        deviations: [{ path: 'outside.txt', reason: 'fixture deviation' }],
      });
      declared = await submit(root);
      gatesAfterDeclared = await gateLog(root);
      replay = await submit(root);
      gatesAfterReplay = await gateLog(root);
    }, 60_000);

    it.each(BAD_BINDINGS.map(([field]) => field))(
      'AC4 rejects a bad %s binding before gates or ledger writes',
      (field) => {
        const row = bindings.find((binding) => binding.field === field);
        expect(row?.code).toBe(1);
        expect(row?.ledgerUnchanged).toBe(true);
        expect(row?.gates).toBe('');
      },
      10_000,
    );

    it('AC4 rejects a malformed result file', () => {
      expect(malformed.code).toBe(1);
    }, 10_000);

    it('AC4 rejects an undeclared changed path before gates run', () => {
      expect(undeclared.code).toBe(1);
      expect(gatesAfterUndeclared).toBe('');
    }, 10_000);

    it('AC4 accepts the declared deviation and runs the gate once', () => {
      expect(declared.code).toBe(0);
      expect(gatesAfterDeclared).toContain('fast');
    }, 10_000);

    it('AC4 rejects a replayed result without gate runs or ledger writes', () => {
      expect(replay.code).toBe(1);
      expect(gatesAfterReplay).toBe(gatesAfterDeclared);
    }, 10_000);
  });

  describe.each([
    ['failure', 1, 'blocked'],
    ['passing', 0, 'validating'],
  ] as const)(
    'AC5 records actual fast gate %s evidence with the declared deviation',
    (_l, exit, state) => {
      let submitted: CliOut;
      let gates = '';
      let last: Packet | undefined;
      let validator: Packet | undefined;

      beforeAll(async () => {
        const root = await fixture();
        await approve(root);
        const packet = await nextPacket(root);
        await writeFile(path.join(root, 'outside.txt'), 'deviation\n');
        await commit(root, 'feat(spec-009): add declared deviation', ['outside.txt']);
        await writeResult(root, packet, {
          status: 'READY',
          files: ['outside.txt'],
          gates: [{ name: 'gate:fast', status: 'pass' }],
          deviations: [{ path: 'outside.txt', reason: 'acceptance evidence fixture' }],
        });
        submitted = await submit(root, [], { GATE_EXIT: String(exit) });
        gates = await gateLog(root);
        last = (await ledgerEvents(root)).at(-1);
        if (exit === 0) validator = await nextPacket(root);
      }, 60_000);

      it('AC5 reports the actual fast gate exit code', () => {
        expect(submitted.code).toBe(exit === 0 ? 0 : 1);
      }, 10_000);

      it('AC5 runs the fast gate', () => {
        expect(gates).toContain('fast');
      }, 10_000);

      it('AC5 records the gate result and the declared deviation in the ledger', () => {
        expect(last).toMatchObject({
          to: state,
          gate: 'gate:fast',
          exit_code: exit,
          deviations: [{ path: 'outside.txt' }],
        });
      }, 10_000);

      if (exit === 0) {
        it('AC5 hands the validator the spec alone and the acceptance suite as its write', () => {
          expect(validator).toMatchObject({
            role: 'validator',
            reads: expect.arrayContaining(['docs/specs/SPEC-009-workflow.md']),
          });
          expect(validator?.reads).toHaveLength(1);
          expect(validator?.writes).toEqual(['tests/acceptance/SPEC-009/**']);
        }, 10_000);
      }
    },
  );
});
