import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { syncProject } from '../../../src/project/index.ts';
import {
  cleanupRoots,
  defaultSpecIssue,
  FakeProject,
  fixture,
  githubBlock,
  pullFor,
  reach,
  runCli,
  spec,
  specIssue,
  transitionTo,
} from './support.ts';

const token = 'ghs_fixture_installation_token_0123';
const relatedBlock = [
  '  related:',
  `    ${spec}:`,
  '      - kind: epic',
  '        title: M2 rollout',
  '        milestone: M2',
  '      - kind: decision',
  '        title: Owner gate',
  '        milestone: M2',
  '      - kind: task',
  '        title: Coordinate rollout',
  '        milestone: M2',
  '        issue: 43',
].join('\n');

const coordinateIssue = {
  number: 43,
  id: 'I_43',
  title: 'Coordinate rollout',
  milestone: 2,
  labels: [],
};

function projectWith(extra: string): string {
  return ['project:', '  enabled: true', '  sprint: Sprint 1', '  size: Small', extra]
    .filter(Boolean)
    .join('\n');
}

function writes(fake: FakeProject) {
  return fake.writes().map((call) => call.method);
}

function createdTitles(fake: FakeProject): string[] {
  return fake.calls
    .filter((call) => call.method === 'createIssue')
    .map((call) => (call.args as [string, number])[0]);
}

async function attempt(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    return error as Error;
  }
  throw new Error('expected the sync to refuse');
}

afterAll(async () => {
  await cleanupRoots();
});

describe('SPEC-012 Project 6 synchronization acceptance', () => {
  it('AC1: creates absent related issues once and reuses them on rerun', async () => {
    const f = await fixture({ projectYaml: projectWith(relatedBlock) });
    f.fake = new FakeProject({
      issues: [defaultSpecIssue(), coordinateIssue],
    });
    await reach(f.root, 'draft');

    const first = await syncProject(f.root, f.schemas, 'SPEC-012', f.fake, token);
    expect(first.issue).toBe(specIssue);
    expect(first.related).toHaveLength(3);
    expect(first.related).toContain(43);
    expect(createdTitles(f.fake).sort()).toEqual(['M2 rollout', 'Owner gate']);
    for (const call of f.fake.calls.filter((c) => c.method === 'createIssue')) {
      expect(call.args[1]).toBe(2);
    }
    const contentIds = f.fake.itemsNow().map((item) => item.contentId);
    expect(contentIds.sort()).toEqual([...new Set(contentIds)].sort());
    expect(contentIds).toHaveLength(4);
    expect(contentIds).toContain('I_43');
    const epicNumber = f.fake.issuesNow().find((issue) => issue.title === 'M2 rollout')?.number;
    expect(epicNumber).toBeDefined();
    expect(f.fake.fieldValue(`I_${epicNumber}`, 'F_KIND')).toEqual({
      singleSelectOptionId: 'KIND_epic',
    });

    const createdBefore = createdTitles(f.fake).length;
    const itemsBefore = f.fake.itemsNow().length;
    const second = await syncProject(f.root, f.schemas, 'SPEC-012', f.fake, token);
    expect(second.related.sort()).toEqual(first.related.sort());
    expect(createdTitles(f.fake)).toHaveLength(createdBefore);
    expect(f.fake.itemsNow()).toHaveLength(itemsBefore);
    await f.cleanup();
  });

  it('AC1: associates a milestone code with a GitHub milestone that has a prefixed title', async () => {
    const f = await fixture({
      projectYaml: projectWith(
        [
          '  related:',
          `    ${spec}:`,
          '      - kind: epic',
          '        title: M2 rollout',
          '        milestone: M2',
        ].join('\n'),
      ),
    });
    f.fake = new FakeProject({
      milestones: [{ number: 2, title: 'M2: Synchronization' }],
      issues: [
        defaultSpecIssue(),
        { number: 60, id: 'I_60', title: 'M2 rollout', milestone: 2, labels: [] },
      ],
    });
    await reach(f.root, 'draft');
    const result = await syncProject(f.root, f.schemas, 'SPEC-012', f.fake, token);
    expect(result.related).toEqual([60]);
    expect(createdTitles(f.fake)).toEqual([]);
    expect(f.fake.itemFor('I_60')).toHaveLength(1);
    await f.cleanup();
  });

  it('AC1: refuses an ambiguous related title without writing', async () => {
    const f = await fixture({
      projectYaml: projectWith(
        [
          '  related:',
          `    ${spec}:`,
          '      - kind: epic',
          '        title: M2 rollout',
          '        milestone: M2',
        ].join('\n'),
      ),
    });
    f.fake = new FakeProject({
      issues: [
        defaultSpecIssue(),
        { number: 61, id: 'I_61', title: 'M2 rollout', milestone: 2, labels: [] },
        { number: 62, id: 'I_62', title: 'M2 rollout', milestone: 2, labels: [] },
      ],
    });
    await reach(f.root, 'draft');
    const error = await attempt(syncProject(f.root, f.schemas, 'SPEC-012', f.fake, token));
    expect(error.message).toMatch(/ambiguous/i);
    expect(writes(f.fake)).toEqual([]);
    await f.cleanup();
  });

  it.each([
    ['draft', 'Ready'],
    ['approved', 'In progress'],
    ['implementing', 'In progress'],
    ['validating', 'In review'],
    ['reviewing', 'In review'],
    ['awaiting_merge', 'In review'],
    ['blocked', 'Blocked'],
    ['merged', 'Done'],
  ] as const)(
    'AC2: projects ledger state %s to Status %s with configured fields',
    async (state, status) => {
      const f = await fixture({ projectYaml: projectWith('') });
      const bound = state === 'awaiting_merge' || state === 'merged';
      f.fake = new FakeProject({ pulls: bound ? [pullFor()] : [] });
      await reach(f.root, state);
      const result = await syncProject(f.root, f.schemas, 'SPEC-012', f.fake, token);
      expect(result.issue).toBe(specIssue);
      expect(f.fake.statusOf('I_15')).toBe(status);
      expect(f.fake.fieldValue('I_15', 'F_WORKSPACE')).toEqual({ text: 'software-factory' });
      expect(f.fake.fieldValue('I_15', 'F_KIND')).toEqual({ singleSelectOptionId: 'KIND_spec' });
      expect(f.fake.fieldValue('I_15', 'F_SPRINT')).toEqual({ singleSelectOptionId: 'SPR_1' });
      expect(f.fake.fieldValue('I_15', 'F_SIZE')).toEqual({ singleSelectOptionId: 'SIZE_Small' });
      await f.cleanup();
    },
  );

  it('AC2: moves one item through successive transitions without adding a second item', async () => {
    const f = await fixture({ projectYaml: projectWith('') });
    f.fake = new FakeProject();
    await reach(f.root, 'draft');
    await syncProject(f.root, f.schemas, 'SPEC-012', f.fake, token);
    expect(f.fake.statusOf('I_15')).toBe('Ready');
    await transitionTo(f.root, 'approved', { internal: true });
    await syncProject(f.root, f.schemas, 'SPEC-012', f.fake, token);
    expect(f.fake.statusOf('I_15')).toBe('In progress');
    expect(f.fake.itemFor('I_15')).toHaveLength(1);
    expect(f.fake.calls.filter((c) => c.method === 'addItem')).toHaveLength(1);
    await f.cleanup();
  });

  it('AC2: applies an explicit project.status override', async () => {
    const f = await fixture({
      projectYaml: projectWith('  status:\n    draft: Todo'),
    });
    f.fake = new FakeProject();
    await reach(f.root, 'draft');
    await syncProject(f.root, f.schemas, 'SPEC-012', f.fake, token);
    expect(f.fake.statusOf('I_15')).toBe('Todo');
    await f.cleanup();
  });

  it('AC3: assigns the owner and copies labels, milestone and fields onto one PR item across two runs', async () => {
    const f = await fixture({ projectYaml: projectWith('') });
    f.fake = new FakeProject({ pulls: [pullFor()] });
    await reach(f.root, 'draft');

    const first = await syncProject(f.root, f.schemas, 'SPEC-012', f.fake, token);
    expect(first.pullRequests).toEqual([50]);
    const afterFirst = f.fake.pullNow(50);
    expect(afterFirst.assignees).toHaveLength(1);
    expect(afterFirst.labels).toEqual(['M2']);
    expect(afterFirst.milestone).toBe(2);
    expect(f.fake.itemFor('PR_50')).toHaveLength(1);
    expect(f.fake.fieldValue('PR_50', 'F_WORKSPACE')).toEqual({ text: 'software-factory' });

    await syncProject(f.root, f.schemas, 'SPEC-012', f.fake, token);
    const afterSecond = f.fake.pullNow(50);
    expect(afterSecond).toEqual(afterFirst);
    expect(f.fake.itemFor('PR_50')).toHaveLength(1);
    expect(f.fake.itemFor('I_15')).toHaveLength(1);
    await f.cleanup();
  });

  it('AC4: accepts an implementation PR that closes its issue', async () => {
    const f = await fixture({ projectYaml: projectWith('') });
    f.fake = new FakeProject({ pulls: [pullFor()] });
    await reach(f.root, 'draft');
    const result = await syncProject(f.root, f.schemas, 'SPEC-012', f.fake, token);
    expect(result.pullRequests).toContain(50);
    await f.cleanup();
  });

  it('AC4: refuses an implementation PR without a Closes #N keyword', async () => {
    const f = await fixture({ projectYaml: projectWith('') });
    f.fake = new FakeProject({
      pulls: [pullFor({ body: 'Implementation of SPEC-012 without a closing keyword' })],
    });
    await reach(f.root, 'draft');
    const error = await attempt(syncProject(f.root, f.schemas, 'SPEC-012', f.fake, token));
    expect(error.message).toMatch(/Closes #15/);
    expect(writes(f.fake)).toEqual([]);
    await f.cleanup();
  });

  it('AC4: accepts a spec-text PR on the linked development branch without closing the issue', async () => {
    const f = await fixture({ projectYaml: projectWith('') });
    const body = 'Spec text for SPEC-012';
    f.fake = new FakeProject({
      pulls: [pullFor({ number: 51, id: 'PR_51', head: 'spec/012-spec-text', body })],
      linked: { [specIssue]: ['spec/012-spec-text'] },
    });
    await reach(f.root, 'draft');
    const result = await syncProject(f.root, f.schemas, 'SPEC-012', f.fake, token);
    expect(result.pullRequests).toContain(51);
    expect(f.fake.pullNow(51).body).toBe(body);
    expect(f.fake.pullNow(51).body).not.toMatch(/Closes #/);
    await f.cleanup();
  });

  it('AC4: refuses a spec-text PR that closes the issue', async () => {
    const f = await fixture({ projectYaml: projectWith('') });
    f.fake = new FakeProject({
      pulls: [
        pullFor({
          number: 52,
          id: 'PR_52',
          head: 'spec/012-spec-text',
          body: 'Spec text\n\nCloses #15',
        }),
      ],
      linked: { [specIssue]: ['spec/012-spec-text'] },
    });
    await reach(f.root, 'draft');
    const error = await attempt(syncProject(f.root, f.schemas, 'SPEC-012', f.fake, token));
    expect(error.message).toMatch(/spec-text|closing|Closes/i);
    expect(writes(f.fake)).toEqual([]);
    await f.cleanup();
  });

  it('AC5: a transient addItem failure after the local transition converges on rerun', async () => {
    const f = await fixture({ projectYaml: projectWith('') });
    f.fake = new FakeProject();
    await reach(f.root, 'draft');
    const eventsBefore = (await f.ledgerEvents()).length;
    f.fake.inject('addItem', new Error('transient 503 from upstream'), 'before');
    const error = await attempt(syncProject(f.root, f.schemas, 'SPEC-012', f.fake, token));
    expect(error.message).toMatch(/503/);
    expect(f.fake.itemsNow()).toHaveLength(0);

    await syncProject(f.root, f.schemas, 'SPEC-012', f.fake, token);
    expect(f.fake.itemFor('I_15')).toHaveLength(1);
    expect(f.fake.statusOf('I_15')).toBe('Ready');
    expect((await f.ledgerEvents()).length).toBe(eventsBefore);
    await f.cleanup();
  });

  it('AC5: a partially applied addItem is found on rerun instead of duplicated', async () => {
    const f = await fixture({ projectYaml: projectWith('') });
    f.fake = new FakeProject();
    await reach(f.root, 'draft');
    f.fake.inject('addItem', new Error('connection reset'), 'after');
    await attempt(syncProject(f.root, f.schemas, 'SPEC-012', f.fake, token));
    expect(f.fake.itemFor('I_15')).toHaveLength(1);

    await syncProject(f.root, f.schemas, 'SPEC-012', f.fake, token);
    expect(f.fake.itemFor('I_15')).toHaveLength(1);
    expect(f.fake.calls.filter((c) => c.method === 'addItem')).toHaveLength(1);
    expect(f.fake.statusOf('I_15')).toBe('Ready');
    await f.cleanup();
  });

  it('AC5: a lost createIssue response is reconciled from the remote issues on rerun', async () => {
    const f = await fixture({
      projectYaml: projectWith(
        [
          '  related:',
          `    ${spec}:`,
          '      - kind: decision',
          '        title: Owner gate',
          '        milestone: M2',
        ].join('\n'),
      ),
    });
    f.fake = new FakeProject();
    await reach(f.root, 'draft');
    f.fake.inject('createIssue', new Error('socket hang up'), 'after');
    await attempt(syncProject(f.root, f.schemas, 'SPEC-012', f.fake, token));
    expect(f.fake.issuesNow().filter((i) => i.title === 'Owner gate')).toHaveLength(1);

    await syncProject(f.root, f.schemas, 'SPEC-012', f.fake, token);
    expect(f.fake.issuesNow().filter((i) => i.title === 'Owner gate')).toHaveLength(1);
    expect(createdTitles(f.fake)).toEqual(['Owner gate']);
    await f.cleanup();
  });

  it('AC5: a failed Status write is retried without replaying the ledger', async () => {
    const f = await fixture({ projectYaml: projectWith('') });
    f.fake = new FakeProject();
    await reach(f.root, 'draft');
    const eventsBefore = (await f.ledgerEvents()).length;
    f.fake.inject('setField', new Error('rate limited'), 'before');
    await attempt(syncProject(f.root, f.schemas, 'SPEC-012', f.fake, token));
    await syncProject(f.root, f.schemas, 'SPEC-012', f.fake, token);
    expect(f.fake.statusOf('I_15')).toBe('Ready');
    expect((await f.ledgerEvents()).length).toBe(eventsBefore);
    await f.cleanup();
  });

  it('AC6: a disarmed factory refuses every remote write', async () => {
    const f = await fixture({ projectYaml: projectWith('') });
    f.fake = new FakeProject();
    await reach(f.root, 'draft');
    await writeFile(join(f.root, 'factory.yaml'), `armed: false\n${projectWith('')}\n`);
    const error = await attempt(syncProject(f.root, f.schemas, 'SPEC-012', f.fake, token));
    expect(error.message).toMatch(/armed/i);
    expect(writes(f.fake)).toEqual([]);
    await f.cleanup();
  });

  it('AC6: refuses when project synchronization is not enabled', async () => {
    const f = await fixture({ projectYaml: projectWith('') });
    f.fake = new FakeProject();
    await reach(f.root, 'draft');
    await writeFile(
      join(f.root, 'factory.yaml'),
      `armed: true\nproject:\n  enabled: false\n${githubBlock()}\n`,
    );
    const error = await attempt(syncProject(f.root, f.schemas, 'SPEC-012', f.fake, token));
    expect(error.message).toMatch(/project/i);
    expect(writes(f.fake)).toEqual([]);
    await f.cleanup();
  });

  it('AC6: refuses an armed factory whose factory.yaml has no github block and writes nothing', async () => {
    const f = await fixture({ projectYaml: projectWith(''), github: false });
    f.fake = new FakeProject();
    await reach(f.root, 'draft');
    const error = await attempt(syncProject(f.root, f.schemas, 'SPEC-012', f.fake, token));
    expect(error.message).toMatch(/github/i);
    expect(writes(f.fake)).toEqual([]);
    await f.cleanup();
  });

  it('AC6: names a missing Status option and writes nothing', async () => {
    const f = await fixture({ projectYaml: projectWith('') });
    f.fake = new FakeProject({ removeStatus: ['In review'] });
    await reach(f.root, 'validating');
    const error = await attempt(syncProject(f.root, f.schemas, 'SPEC-012', f.fake, token));
    expect(error.message).toMatch(/In review/);
    expect(writes(f.fake)).toEqual([]);
    await f.cleanup();
  });

  it('AC6: refuses an ambiguous Status option name', async () => {
    const f = await fixture({ projectYaml: projectWith('') });
    f.fake = new FakeProject({ duplicateStatus: 'Ready' });
    await reach(f.root, 'draft');
    const error = await attempt(syncProject(f.root, f.schemas, 'SPEC-012', f.fake, token));
    expect(error.message).toMatch(/ambiguous|Ready/i);
    expect(writes(f.fake)).toEqual([]);
    await f.cleanup();
  });

  it('AC6: names a configured Sprint that matches no project option', async () => {
    const f = await fixture({
      projectYaml: 'project:\n  enabled: true\n  sprint: Sprint 9\n  size: Small',
    });
    f.fake = new FakeProject();
    await reach(f.root, 'draft');
    const error = await attempt(syncProject(f.root, f.schemas, 'SPEC-012', f.fake, token));
    expect(error.message).toMatch(/Sprint 9/);
    expect(writes(f.fake)).toEqual([]);
    await f.cleanup();
  });

  it('AC6: refuses when the spec front-matter issue is absent from the repository', async () => {
    const f = await fixture({ projectYaml: projectWith('') });
    f.fake = new FakeProject({ issues: [] });
    await reach(f.root, 'draft');
    const error = await attempt(syncProject(f.root, f.schemas, 'SPEC-012', f.fake, token));
    expect(error.message).toMatch(/#?15/);
    expect(writes(f.fake)).toEqual([]);
    await f.cleanup();
  });

  it('AC6: reports insufficient rights without writing or echoing the token', async () => {
    const f = await fixture({ projectYaml: projectWith('') });
    f.fake = new FakeProject();
    f.fake.failIdentity(new Error('Resource not accessible by integration'));
    await reach(f.root, 'draft');
    const error = await attempt(syncProject(f.root, f.schemas, 'SPEC-012', f.fake, token));
    expect(error.message).toMatch(/not accessible/);
    expect(error.message).not.toContain(token);
    expect(writes(f.fake)).toEqual([]);
    await f.cleanup();
  });

  it('AC6: the CLI exits 1 with a diagnostic for a disarmed factory and never prints the token', async () => {
    const f = await fixture({ projectYaml: projectWith('') });
    await writeFile(join(f.root, 'factory.yaml'), `armed: false\n${projectWith('')}\n`);
    const result = await runCli(f.root, ['sync', spec], { GITHUB_APP_TOKEN: token });
    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/armed/i);
    expect(`${result.stdout}${result.stderr}`).not.toContain(token);
    await f.cleanup();
  });

  it('AC6: the CLI exits 2 for invalid usage', async () => {
    const f = await fixture({ projectYaml: projectWith('') });
    const badId = await runCli(f.root, ['sync', 'SPEC-12'], { GITHUB_APP_TOKEN: token });
    expect(badId.code).toBe(2);
    expect(badId.stderr.length).toBeGreaterThan(0);
    const missing = await runCli(f.root, ['sync'], { GITHUB_APP_TOKEN: token });
    expect(missing.code).toBe(2);
    await f.cleanup();
  });
});
