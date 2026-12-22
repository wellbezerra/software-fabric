import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { Packet } from '../../../src/workflow/assignment.ts';
import { type Behaviour, commitAll, git, spec } from './fixture.ts';
import {
  conflicting,
  defaultUpdate,
  events,
  implementer,
  result,
  run,
  seed,
  state,
  steps,
  text,
  useFixture,
  verdictResult,
  world,
} from './update-support.ts';

useFixture();

it.each([
  ['develop advanced on other files', true],
  ['no remote develop', false],
])('AC1 a clean branch changes nothing: %s', async (_name, advanced) => {
  const d = seed({ 'other.txt': 'x\n' });
  state.fx.approve();
  const w = world(advanced ? d : null);
  const outcome = await run(w, { implementer: implementer() }).done;
  expect(outcome.exitCode, outcome.stderr).toBe(0);
  expect(steps(outcome.lines)).toEqual([
    'implementer',
    'validator',
    'publish',
    'pr-reviewer',
    'merge',
  ]);
  expect(events().some((event) => event.update !== undefined)).toBe(false);
});

it('AC2 records the update before any push, leaving the checkout alone', async () => {
  const d = seed(conflicting);
  state.fx.approve();
  const w = world(d);
  // The update implementer produces nothing, so drive stops right after recording the update.
  const { launched, done } = run(w, { implementer: implementer(() => null) });
  const outcome = await done;
  expect(steps(outcome.lines).slice(0, 3)).toEqual(['implementer', 'validator', 'update']);
  expect(outcome.lines[2]).toMatchObject({
    role: 'orchestrator',
    tool: 'factory',
    state_before: 'reviewing',
    state_after: 'implementing',
    exit_code: 0,
  });
  const entry = events().at(-1);
  expect(entry).toMatchObject({
    from: 'reviewing',
    to: 'implementing',
    role: 'planner',
    model: 'factory',
    tool: 'factory',
    update: { develop_sha: d, files: ['README.md'] },
  });
  expect(entry?.sha).toBe(git(state.fx.tree, 'rev-parse', 'HEAD'));
  expect(w.transport.push).not.toHaveBeenCalled();
  expect(git(state.fx.tree, 'status', '--porcelain')).toBe('');
  expect(launched.calls.map((call) => call.role)).toEqual([
    'implementer',
    'validator',
    'implementer',
  ]);
  expect(git(state.fx.cwd, 'worktree', 'list').split('\n')).toHaveLength(2);
});

it('AC2 an awaiting_merge branch that conflicts at merge is updated, reviewed and merged', async () => {
  const d = seed(conflicting);
  state.fx.approve();
  const w = world(null);
  const { launched, done } = run(w, {
    implementer: implementer(),
    'pr-reviewer': (call, packet) => {
      w.developHead = d;
      return verdictResult(call, packet, { verdict: 'APPROVED', findings: [], pr: 7 });
    },
  });
  const outcome = await done;
  expect(outcome.exitCode, outcome.stderr).toBe(0);
  expect(steps(outcome.lines)).toEqual([
    'implementer',
    'validator',
    'publish',
    'pr-reviewer',
    'update',
    'implementer',
    'publish',
    'pr-reviewer',
    'merge',
  ]);
  expect(outcome.lines[4]).toMatchObject({
    state_before: 'awaiting_merge',
    state_after: 'implementing',
  });
  expect(launched.calls.filter((call) => call.role === 'validator')).toHaveLength(1);
  expect(events().at(-1)?.to).toBe('merged');
});

it('AC3 gives the update implementer a marked packet, even with two rounds recorded', async () => {
  const d = seed(conflicting);
  state.fx.approve();
  const w = world(null);
  let seen: Packet | undefined;
  let prompt = '';
  let round = 0;
  const { launched, done } = run(w, {
    implementer: (call, packet) => {
      if (!packet.update) {
        round += 1;
        text('README.md', `one\nspec${round}\nthree\n`, call.cwd);
        commitAll(call.cwd, 'feat: spec change');
        return result(call, packet, { files: ['README.md'] });
      }
      seen = packet;
      prompt = String(call.args[1]);
      return defaultUpdate(call, packet);
    },
    // The first review asks for changes (a second round); develop moves after it.
    'pr-reviewer': (call, packet) => {
      w.developHead = d;
      return verdictResult(call, packet, {
        verdict: 'CHANGES_REQUESTED',
        findings: [{ file: 'README.md', line: 1, severity: 'blocker', problem: 'again' }],
        pr: 7,
      });
    },
  });
  await done;
  expect(events().filter((event) => event.gate === 'gate:full' && !event.update)).toHaveLength(2);
  expect(seen?.update).toEqual({ develop_sha: d, files: ['README.md'] });
  expect(seen?.base_sha).toBe(events().find((event) => event.update)?.sha);
  expect(seen?.writes).toEqual(['README.md']);
  expect(prompt).toContain(d);
  expect(prompt).toContain('- README.md');
  expect(prompt).toContain('chore(SPEC-009): merge develop into the spec branch');
  expect(launched.calls.filter((call) => call.role === 'implementer')).toHaveLength(3);
});

it('AC4 stops on a conflict outside the Expected files and on a missing develop head', async () => {
  // The validator and develop both add the same acceptance file, which no Expected file covers.
  const clash = `tests/acceptance/${spec}/x.txt`;
  mkdirSync(join(state.fx.cwd, `tests/acceptance/${spec}`), { recursive: true });
  const d = seed({ [clash]: 'develop\n' });
  state.fx.approve();
  const w = world(d);
  const validator: Behaviour = (call, packet) => {
    mkdirSync(join(call.cwd, `tests/acceptance/${spec}`), { recursive: true });
    text(clash, 'validator\n', call.cwd);
    commitAll(call.cwd, 'test: acceptance');
    return verdictResult(call, packet, {
      verdict: 'VALIDATED',
      criteria: Array.from({ length: 8 }, (_, i) => ({
        id: `AC${i + 1}`,
        status: 'pass',
        duration_ms: 1,
      })),
    });
  };
  const { launched, done } = run(w, { implementer: implementer(), validator });
  const first = await done;
  expect(first.exitCode).toBe(1);
  expect(first.stderr).toContain(
    `SPEC-009 conflicts with develop ${d} outside its Expected files: ${clash}; the owner decides the scope`,
  );
  expect(launched.calls).toHaveLength(2);
  expect(w.transport.push).not.toHaveBeenCalled();
  expect(events().at(-1)?.to).toBe('reviewing');

  const ledgerFile = join(state.fx.tree, 'docs/ledger', `${spec}.jsonl`);
  const ledger = readFileSync(ledgerFile, 'utf8');
  const missing = 'c'.repeat(40);
  w.developHead = missing;
  const again = run(w, { implementer: implementer() });
  const second = await again.done;
  expect(second.exitCode).toBe(1);
  expect(second.stderr).toContain(
    `develop head ${missing} is not in the local repository; fetch develop`,
  );
  expect(again.launched.calls).toHaveLength(0);
  expect(w.transport.push).not.toHaveBeenCalled();
  expect(readFileSync(ledgerFile, 'utf8')).toBe(ledger);
});

it('AC6 a green update returns to review and merges without a new validation', async () => {
  const d = seed(conflicting);
  state.fx.approve();
  const w = world(d);
  const { launched, done } = run(w, { implementer: implementer() });
  const outcome = await done;
  expect(outcome.exitCode, outcome.stderr).toBe(0);
  expect(steps(outcome.lines)).toEqual([
    'implementer',
    'validator',
    'update',
    'implementer',
    'publish',
    'pr-reviewer',
    'merge',
  ]);
  const history = events();
  const roles = launched.calls.map((call) => call.role);
  expect(roles.filter((role) => role === 'validator')).toHaveLength(1);
  expect(roles.filter((role) => role === 'implementer')).toHaveLength(2);
  const green = history.find((event) => event.update && event.from === 'implementing');
  expect(green).toMatchObject({
    to: 'reviewing',
    role: 'implementer',
    gate: 'gate:full',
    exit_code: 0,
    round: 1,
    update: { develop_sha: d, files: ['README.md'] },
  });
  const merged = green?.sha as string;
  expect(git(state.fx.tree, 'rev-list', '--parents', '-n', '1', merged).split(' ')).toEqual([
    merged,
    history.find((event) => event.update)?.sha,
    d,
  ]);
  expect(history.filter((event) => event.to === 'validating')).toHaveLength(1);
  expect(w.transport.push).toHaveBeenCalledWith(expect.any(String), merged);
  expect(history.at(-1)).toMatchObject({ to: 'merged', sha: merged });
});
