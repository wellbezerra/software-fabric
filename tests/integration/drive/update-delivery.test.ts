import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { verifyHistory } from '../../../src/ledger/index.ts';
import type { LaunchSpec } from '../../../src/run/types.ts';
import { loadPacket, type Packet, packetPath } from '../../../src/workflow/assignment.ts';
import { deliveryCommand } from '../../../src/workflow/delivery.ts';
import { workflow } from '../../../src/workflow/index.ts';
import { type Behaviour, commitAll, git, schemas, spec } from './fixture.ts';
import {
  conflicting,
  defaultUpdate,
  events,
  implementer,
  type Merge,
  mergeDevelop,
  result,
  run,
  seed,
  state,
  text,
  useFixture,
  world,
} from './update-support.ts';

useFixture();

/** Drives to the update implementer with `update` as its behaviour; returns the outcome. */
async function updateWith(update: Merge) {
  const d = seed(conflicting);
  state.fx.approve();
  const w = world(d);
  const { done } = run(w, { implementer: implementer(update) });
  return { w, outcome: await done };
}

const resolved = (call: LaunchSpec) => text('README.md', 'one\nresolved\nthree\n', call.cwd);

it.each([
  [
    'not a merge of the parents',
    (call: LaunchSpec, packet: Packet) => {
      resolved(call);
      commitAll(call.cwd, 'chore(SPEC-009): not a merge');
      return result(call, packet);
    },
    'is not a merge of',
  ],
  [
    'a change outside the writes',
    (call: LaunchSpec, packet: Packet) => {
      mergeDevelop(call, packet);
      resolved(call);
      text('extra.txt', 'extra\n', call.cwd);
      commitAll(call.cwd, 'chore(SPEC-009): merge develop');
      return result(call, packet);
    },
    'outside the writes: extra.txt',
  ],
  [
    'a revert of develop work outside the writes',
    (call: LaunchSpec, packet: Packet) => {
      mergeDevelop(call, packet);
      resolved(call);
      git(call.cwd, 'rm', '-qf', 'develop-only.txt');
      commitAll(call.cwd, 'chore(SPEC-009): merge develop');
      return result(call, packet);
    },
    'outside the writes: develop-only.txt',
  ],
  [
    'a change to the acceptance suite',
    (call: LaunchSpec, packet: Packet) => {
      mergeDevelop(call, packet);
      resolved(call);
      git(call.cwd, 'rm', '-qrf', `tests/acceptance/${spec}`);
      commitAll(call.cwd, 'chore(SPEC-009): merge develop');
      return result(call, packet);
    },
    `changes tests/acceptance/${spec}`,
  ],
  [
    'a declared deviation',
    (call: LaunchSpec, packet: Packet) =>
      Object.assign(defaultUpdate(call, packet), {
        deviations: [{ path: 'README.md', reason: 'because' }],
      }),
    'declares deviations',
  ],
  [
    'a message that is not Conventional Commits',
    (call: LaunchSpec, packet: Packet) => {
      mergeDevelop(call, packet);
      resolved(call);
      commitAll(call.cwd, 'merge develop into the branch');
      return result(call, packet);
    },
    'commit message header',
  ],
  [
    'a git-style Merge header',
    (call: LaunchSpec, packet: Packet) => {
      mergeDevelop(call, packet);
      resolved(call);
      commitAll(call.cwd, 'Merge develop into the spec branch');
      return result(call, packet);
    },
    'commit message header',
  ],
  [
    'BLOCKED with HEAD moved',
    (call: LaunchSpec, packet: Packet) => {
      text('README.md', 'one\nmoved\nthree\n', call.cwd);
      commitAll(call.cwd, 'chore(SPEC-009): move');
      return result(call, packet, { status: 'BLOCKED', notes: 'wider fix' });
    },
    'is BLOCKED but HEAD moved',
  ],
  [
    'BLOCKED with a merge in progress',
    (call: LaunchSpec, packet: Packet) => {
      mergeDevelop(call, packet);
      return result(call, packet, { status: 'BLOCKED', notes: 'wider fix' });
    },
    'leaves a merge in progress',
  ],
])('AC5 refuses %s before any gate or ledger write', async (_name, update, message) => {
  const { outcome } = await updateWith(update);
  expect(outcome.exitCode).toBe(1);
  expect(outcome.stderr).toContain('update delivery');
  expect(outcome.stderr).toContain(message);
  const history = events();
  expect(history.at(-1)).toMatchObject({ from: 'reviewing', to: 'implementing' });
  expect(history.filter((event) => event.gate === 'gate:full')).toHaveLength(1);
});

it('AC5 accepts a merge that resolves only the files', async () => {
  const { outcome } = await updateWith(defaultUpdate);
  expect(outcome.exitCode, outcome.stderr).toBe(0);
});

it('AC5 refuses a bad delivery through submit too, before any ledger write', async () => {
  const d = seed(conflicting);
  state.fx.approve();
  await run(world(d), { implementer: implementer(() => null) }).done;
  const { tree } = state.fx;
  const tip = verifyHistory(tree, spec).tip as string;
  const packet = loadPacket(schemas, packetPath(tree, spec, tip));
  expect(packet.update?.develop_sha).toBe(d);
  text('README.md', 'one\nresolved\nthree\n', tree);
  commitAll(tree, 'chore(SPEC-009): not a merge');
  const bad = result({ command: 'claude', cwd: tree } as LaunchSpec, packet);
  writeFileSync(join(tree, packet.result_path), JSON.stringify(bad));
  const ledgerFile = join(tree, 'docs/ledger', `${spec}.jsonl`);
  const ledger = readFileSync(ledgerFile, 'utf8');
  expect(() => workflow(tree, schemas, 'submit', [spec], state.fx.cwd)).toThrow(/^update delivery/);
  expect(readFileSync(ledgerFile, 'utf8')).toBe(ledger);
});

it('AC7 a red update blocks for implementation and recovery starts a counted round', async () => {
  const d = seed(conflicting);
  const { cwd } = state.fx;
  writeFileSync(
    join(cwd, 'package.json'),
    JSON.stringify({
      scripts: {
        'gate:fast': 'true',
        'gate:full': `node -e "process.exit(require('fs').readFileSync('README.md','utf8').includes('RED')?1:0)"`,
      },
    }),
  );
  commitAll(cwd, 'chore: red gate');
  state.fx.approve();
  const w = world(d);
  const red: Merge = (call, packet) => {
    mergeDevelop(call, packet);
    text('README.md', 'one\nRED\nthree\n', call.cwd);
    commitAll(call.cwd, 'chore(SPEC-009): merge develop');
    return result(call, packet);
  };
  const outcome = await run(w, { implementer: implementer(red) }).done;
  expect(outcome.exitCode).toBe(1);
  const blocked = events().at(-1);
  expect(blocked).toMatchObject({
    from: 'implementing',
    to: 'blocked',
    gate: 'gate:full',
    round: 1,
    update: { develop_sha: d },
  });
  expect(blocked?.exit_code).not.toBe(0);

  const fix: Behaviour = (call, packet) => {
    text('README.md', 'one\nfixed\nthree\n', call.cwd);
    commitAll(call.cwd, 'fix: resolve the merge');
    return result(call, packet, { files: ['README.md'] });
  };
  await run(w, { implementer: fix }, ['--recover', 'implementation'], 3).done;
  expect(
    events()
      .filter((event) => event.to === 'validating')
      .map((e) => e.round),
  ).toEqual([1, 2]);
});

it('AC7 a BLOCKED update at the base blocks without a validation round', async () => {
  const { outcome } = await updateWith((call, packet) =>
    result(call, packet, { status: 'BLOCKED', notes: 'needs a wider fix' }),
  );
  expect(outcome.exitCode).toBe(1);
  const blocked = events().at(-1);
  expect(blocked).toMatchObject({ from: 'implementing', to: 'blocked', verdict: 'BLOCKED' });
  expect(blocked?.gate).toBeUndefined();
  expect(blocked?.sha).toBe(events().find((event) => event.update)?.sha);
  expect(events().filter((event) => event.to === 'validating')).toHaveLength(1);
});

it('AC8 accepts the update head and refuses a later commit and a forged event', async () => {
  const d = seed(conflicting);
  state.fx.approve();
  const w = world(d);
  await run(w, { implementer: implementer() }, [], 4).done;
  expect(events().at(-1)?.to).toBe('reviewing');

  const { tree } = state.fx;
  const ledgerFile = join(tree, 'docs/ledger', `${spec}.jsonl`);
  const original = readFileSync(ledgerFile, 'utf8');
  const forge = (replace: (line: string) => string) => {
    const lines = original.trimEnd().split('\n');
    lines[lines.length - 1] = replace(lines.at(-1) as string);
    writeFileSync(ledgerFile, `${lines.join('\n')}\n`);
  };
  const reviewed = events().find((event) => event.update)?.sha as string;
  const last = events().at(-1)?.sha as string;
  forge((line) => line.replace(last, reviewed));
  expect(() => verifyHistory(tree, spec)).toThrow(/not a merge of its head and develop/);
  forge((line) => line.replace('"role":"implementer"', '"role":"planner"'));
  expect(() => verifyHistory(tree, spec)).toThrow();
  writeFileSync(ledgerFile, original);

  text('late.txt', 'late\n', tree);
  commitAll(tree, 'chore(SPEC-009): late');
  await expect(
    deliveryCommand(tree, schemas, 'publish', [spec], w.transport, 'token'),
  ).rejects.toThrow(/verified independent validation/);
  git(tree, 'reset', '-q', '--hard', last);
  const published = await deliveryCommand(tree, schemas, 'publish', [spec], w.transport, 'token');
  expect(published.data.sha).toBe(last);
});

it('AC8 refuses a PR reviewer on the model of an update implementer', async () => {
  const d = seed(conflicting);
  state.fx.approve();
  const w = world(d);
  // The first implementer is on the openai rail; stop right after the update is recorded.
  await run(w, { implementer: implementer(() => null) }, ['--rail', 'implementer=openai'], 3).done;
  // The openai PR reviewer is made to share the model of the claude update implementer.
  const file = join(state.fx.cwd, 'models.yaml');
  const models = readFileSync(file, 'utf8');
  const marker = '    pr-reviewer:\n      model: gpt-6-luna';
  expect(models).toContain(marker);
  writeFileSync(file, models.replace(marker, '    pr-reviewer:\n      model: claude-sonnet-5-5'));
  const outcome = await run(w, { implementer: implementer() }, [
    '--rail',
    'implementer=claude',
    '--rail',
    'pr-reviewer=openai',
  ]).done;
  expect(outcome.exitCode).toBe(1);
  expect(outcome.stderr).toContain("used the implementer's model claude-sonnet-5-5");
});
