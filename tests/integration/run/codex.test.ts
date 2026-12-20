import { mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { runCommand } from '../../../src/run/index.ts';
import { createLauncher } from '../../../src/run/launcher.ts';
import type { TraceRequest } from '../../../src/run/types.ts';
import {
  codexStream,
  endpoint,
  type Fixture,
  fake,
  git,
  gitCommit,
  ingest,
  makeFixture,
  schemas,
  spec,
} from './codex-fixture.ts';

let fx: Fixture;
const env = (extra: Record<string, string> = {}) => ({ PATH: process.env.PATH, ...extra });
const args = (tool: string, role = 'implementer') => [role, spec, '--tool', tool];
const price = 'prices:\n  gpt-6.2-sol:\n    input_usd_per_mtok: 2\n    output_usd_per_mtok: 10\n';
const config = (extra = '') => writeFileSync(join(fx.cwd, 'factory.yaml'), `armed: true\n${extra}`);

function records(): Record<string, unknown>[] {
  const dir = join(fx.cwd, '.factory/runs', spec);
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json') && !f.endsWith('.settings.json'))
    .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')));
}

beforeEach(() => {
  fx = makeFixture();
});
afterEach(() => fx.cleanup());

it('AC1 starts one codex session only for an openai packet and refuses every mismatch', async () => {
  const packet = fx.assign('openai');
  const { calls, launcher } = fake(fx, packet);
  const before = fx.ledger();
  await expect(
    runCommand(fx.cwd, schemas, args('claude'), { launcher, env: env() }),
  ).rejects.toMatchObject({ exitCode: 1, message: expect.stringContaining('openai, not claude') });
  await expect(
    runCommand(fx.cwd, schemas, args('codex', 'validator'), { launcher, env: env() }),
  ).rejects.toMatchObject({ exitCode: 1 });
  expect(calls).toHaveLength(0);
  const out = await runCommand(fx.cwd, schemas, args('codex'), { launcher, env: env() });
  expect(out.exitCode).toBe(0);
  expect(calls).toHaveLength(1);
  expect(calls[0]?.command).toBe('codex');
  expect(calls[0]?.args[calls[0].args.indexOf('-m') + 1]).toBe(packet.model);
  expect(out.data).toMatchObject({ tool: 'codex', model: packet.model, session_id: 'thread-1' });
  expect(fx.ledger()).toBe(before);
});

it('AC1 refuses codex for a claude packet before any session', async () => {
  const packet = fx.assign('claude');
  const { calls, launcher } = fake(fx, packet);
  await expect(
    runCommand(fx.cwd, schemas, args('codex'), { launcher, env: env() }),
  ).rejects.toMatchObject({ exitCode: 1, message: expect.stringContaining('claude, not openai') });
  expect(calls).toHaveLength(0);
});

const writeIn = (tree: string, name: string) => {
  mkdirSync(join(tree, name, '..'), { recursive: true });
  writeFileSync(join(tree, name), 'x');
};

for (const tool of ['codex', 'claude'] as const) {
  it(`AC3 enforces the write policy after a ${tool} session`, async () => {
    const packet = fx.assign(tool === 'codex' ? 'openai' : 'claude');
    const run = (act: (tree: string) => void) =>
      runCommand(fx.cwd, schemas, args(tool), {
        ...fake(fx, packet, { tool, act }),
        env: env(),
      });

    const inside = await run((t) => writeIn(t, 'src/workflow/new.ts'));
    expect(inside.exitCode).toBe(0);
    expect(inside.data.write_violations).toEqual([]);

    const committedInside = await run((t) => {
      writeIn(t, 'src/workflow/committed.ts');
      gitCommit(t);
    });
    expect(committedInside.exitCode).toBe(0);

    const ignored = await run((t) => writeIn(t, 'ignored.out'));
    expect(ignored.exitCode).toBe(1);
    expect(ignored.data.write_violations).toEqual(['ignored.out']);
    rmSync(join(fx.tree, 'ignored.out'));

    const uncommitted = await run((t) => {
      writeIn(t, 'docs/x.md');
      writeIn(t, 'src/workflow/ok.ts');
    });
    expect(uncommitted.exitCode).toBe(1);
    expect(uncommitted.data.write_violations).toEqual(['docs/x.md']);
    expect(uncommitted.diagnostic).toContain('docs/x.md');
    expect(uncommitted.data.outcome).toBe('failed');

    // Committed outside, tracked edit, staged add and force-added ignored file.
    const mixed = await run((t) => {
      writeIn(t, 'outside-committed.txt');
      gitCommit(t);
      writeFileSync(join(t, 'models.yaml'), 'changed\n');
      writeIn(t, 'staged.txt');
      git(t, 'add', 'staged.txt');
      writeIn(t, 'ignored.out');
      git(t, 'add', '--force', '--', 'ignored.out');
      writeIn(t, 'untracked.txt');
    });
    expect(mixed.exitCode).toBe(1);
    expect(mixed.data.write_violations).toEqual(
      expect.arrayContaining([
        'ignored.out',
        'models.yaml',
        'outside-committed.txt',
        'staged.txt',
        'untracked.txt',
      ]),
    );
    const onDisk = records().filter((r) => (r.write_violations as string[]).length > 0);
    expect(onDisk).toHaveLength(3);
  });
}

for (const tool of ['codex', 'claude'] as const) {
  const outside = async (act: (t: string) => void, prepare?: (t: string) => void) => {
    const packet = fx.assign(tool === 'codex' ? 'openai' : 'claude');
    const go = (fn: (t: string) => void) =>
      runCommand(fx.cwd, schemas, args(tool), {
        ...fake(fx, packet, { tool, act: fn }),
        env: env(),
      });
    if (prepare) await go(prepare);
    return go(act);
  };

  it(`AC3 catches an out-of-scope file committed then deleted (${tool})`, async () => {
    const out = await outside((t) => {
      writeIn(t, 'gone.txt');
      gitCommit(t);
      rmSync(join(t, 'gone.txt'));
      gitCommit(t, 'remove');
    });
    expect(out.exitCode).toBe(1);
    expect(out.data.write_violations).toEqual(['gone.txt']);
  });

  it(`AC3 catches a rename out of scope (${tool})`, async () => {
    const out = await outside((t) => {
      mkdirSync(join(t, 'src/workflow'), { recursive: true });
      git(t, 'mv', 'models.yaml', 'src/workflow/models.yaml');
    });
    expect(out.exitCode).toBe(1);
    expect(out.data.write_violations).toEqual(['models.yaml']);
  });

  it(`AC3 catches deleting an out-of-scope tracked file (${tool})`, async () => {
    const out = await outside((t) => rmSync(join(t, 'models.yaml')));
    expect(out.exitCode).toBe(1);
    expect(out.data.write_violations).toEqual(['models.yaml']);
  });

  it(`AC3 catches a new gitignored file out of scope (${tool})`, async () => {
    const out = await outside((t) => writeIn(t, 'ignored.out'));
    expect(out.exitCode).toBe(1);
    expect(out.data.write_violations).toEqual(['ignored.out']);
  });

  it(`AC3 accepts a pre-existing ignored file left untouched (${tool})`, async () => {
    const out = await outside(
      () => undefined,
      (t) => writeIn(t, 'ignored.out'),
    );
    expect(out.exitCode).toBe(0);
    expect(out.data.write_violations).toEqual([]);
  });
}

it('AC3 compares against the HEAD of the session start, not the packet base', async () => {
  const packet = fx.assign('openai');
  await runCommand(fx.cwd, schemas, args('codex'), {
    ...fake(fx, packet, {
      act: (t) => {
        writeIn(t, 'earlier.txt');
        gitCommit(t);
      },
    }),
    env: env(),
  });
  const next = await runCommand(fx.cwd, schemas, args('codex'), {
    ...fake(fx, packet, { act: (t) => writeIn(t, 'src/workflow/later.ts') }),
    env: env(),
  });
  expect(next.data.write_violations).toEqual([]);
  expect(next.exitCode).toBe(0);
});

it('AC4 computes the cost from the configured price, or null without one', async () => {
  const packet = fx.assign('openai');
  const run = () => runCommand(fx.cwd, schemas, args('codex'), { ...fake(fx, packet), env: env() });
  expect((await run()).data).toMatchObject({
    session_id: 'thread-1',
    input_tokens: 1000,
    cached_input_tokens: 400,
    output_tokens: 200,
    cost_usd: null,
  });
  config(price);
  expect((await run()).data.cost_usd).toBe(0.004);
  config(`${price}    cached_input_usd_per_mtok: 0.5\n`);
  expect((await run()).data.cost_usd).toBe(0.0034);
  config('prices:\n  other-model:\n    input_usd_per_mtok: 1\n    output_usd_per_mtok: 1\n');
  expect((await run()).data.cost_usd).toBeNull();
  config('prices:\n  gpt-6.2-sol:\n    input_usd_per_mtok: -1\n    output_usd_per_mtok: 1\n');
  await expect(run()).rejects.toMatchObject({ exitCode: 1 });
});

it('AC5 posts one span with the bearer header and keeps the key out of everything', async () => {
  const packet = fx.assign('openai');
  config(price);
  const requests: TraceRequest[] = [];
  const { calls, launcher } = fake(fx, packet);
  const out = await runCommand(fx.cwd, schemas, args('codex'), {
    launcher,
    env: env({ LANGWATCH_OTEL_ENDPOINT: `${endpoint}/`, LANGWATCH_INGEST_KEY_FILE: fx.keyFile }),
    exporter: async (request) => {
      requests.push(request);
    },
  });
  expect(out.exitCode).toBe(0);
  expect(requests).toHaveLength(1);
  const request = requests[0] as TraceRequest;
  expect(request.url).toBe(`${endpoint}/v1/traces`);
  expect(request.headers.Authorization).toBe(`Bearer ${ingest}`);
  const span = JSON.parse(request.body).resourceSpans[0].scopeSpans[0].spans[0];
  const attrs = Object.fromEntries(
    span.attributes.map((a: { key: string; value: Record<string, unknown> }) => [
      a.key,
      Object.values(a.value)[0],
    ]),
  );
  expect(attrs).toMatchObject({
    'factory.spec': spec,
    'factory.role': 'implementer',
    'factory.tool': 'codex',
    'factory.model': packet.model,
    'factory.input_tokens': '1000',
    'factory.output_tokens': '200',
    'factory.cost_usd': 0.004,
    'factory.exit_status': '0',
    'factory.outcome': 'ok',
  });
  const call = calls[0];
  const everything = [
    JSON.stringify(call?.args),
    JSON.stringify(call?.env),
    JSON.stringify(out),
    request.body,
    ...readdirSync(join(fx.cwd, '.factory/runs', spec)).map((f) =>
      readFileSync(join(fx.cwd, '.factory/runs', spec, f), 'utf8'),
    ),
  ].join('\n');
  expect(everything).not.toContain(ingest);
  expect(Object.keys(call?.env ?? {}).filter((n) => /OTEL|LANGWATCH/.test(n))).toEqual([]);
  expect(records()[0]?.telemetry).toBe(true);
});

it('AC5 exports nothing when the endpoint is unset or blank', async () => {
  const packet = fx.assign('openai');
  for (const value of [undefined, '  ']) {
    const requests: TraceRequest[] = [];
    const out = await runCommand(fx.cwd, schemas, args('codex'), {
      ...fake(fx, packet),
      env: env({ ...(value === undefined ? {} : { LANGWATCH_OTEL_ENDPOINT: value }) }),
      exporter: async (r) => void requests.push(r),
    });
    expect(out.exitCode).toBe(0);
    expect(requests).toEqual([]);
  }
});

it('AC5 only warns when the exporter fails or the key file is unusable', async () => {
  const packet = fx.assign('openai');
  const base = { LANGWATCH_OTEL_ENDPOINT: endpoint };
  const failing = await runCommand(fx.cwd, schemas, args('codex'), {
    ...fake(fx, packet),
    env: env({ ...base, LANGWATCH_INGEST_KEY_FILE: fx.keyFile }),
    exporter: async () => {
      throw new Error(`collector said ${ingest}`);
    },
  });
  expect(failing.exitCode).toBe(0);
  expect(failing.warnings).toHaveLength(1);
  expect(failing.diagnostic).toContain('trace not exported');
  expect(failing.diagnostic).not.toContain(ingest);
  const missing = await runCommand(fx.cwd, schemas, args('codex'), {
    ...fake(fx, packet),
    env: env({ ...base, LANGWATCH_INGEST_KEY_FILE: join(fx.cwd, 'no-such-file') }),
    exporter: async () => {
      throw new Error('must not be called');
    },
  });
  expect(missing.exitCode).toBe(0);
  expect(missing.warnings).toHaveLength(1);
});

it('AC5 posts to a real collector with the default exporter', async () => {
  const packet = fx.assign('openai');
  const seen: { url?: string | undefined; auth?: string | undefined; body: string }[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push({ url: req.url, auth: req.headers.authorization, body });
      res.statusCode = seen.length === 1 ? 200 : 500;
      res.end('{}');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/otel`;
  try {
    const run = () =>
      runCommand(fx.cwd, schemas, args('codex'), {
        ...fake(fx, packet),
        env: env({ LANGWATCH_OTEL_ENDPOINT: url, LANGWATCH_INGEST_KEY_FILE: fx.keyFile }),
      });
    expect((await run()).warnings).toEqual([]);
    expect(seen[0]).toMatchObject({ url: '/otel/v1/traces', auth: `Bearer ${ingest}` });
    const failed = await run();
    expect(failed.exitCode).toBe(0);
    expect(failed.warnings[0]).toContain('collector answered 500');
  } finally {
    server.close();
  }
});

it('AC6 fails with a specific diagnostic, writes a record and leaves the ledger alone', async () => {
  const packet = fx.assign('openai');
  const before = fx.ledger();
  const cases: [Parameters<typeof fake>[2], string][] = [
    [{ outcome: { exitCode: null, stdout: '', spawnError: 'ENOENT' } }, 'codex binary not found'],
    [{ outcome: { exitCode: 3 } }, 'codex exited with status 3'],
    [{ stdout: '{"type":"thread.started","thread_id":"t"}' }, 'no turn.completed'],
    [{ stdout: 'garbage' }, 'no turn.completed'],
    [{ outcome: { exitCode: null, timedOut: true } }, 'exceeded 2 minutes'],
  ];
  let count = 0;
  for (const [opts, text] of cases) {
    const out = await runCommand(fx.cwd, schemas, [...args('codex'), '--timeout-minutes', '2'], {
      ...fake(fx, packet, opts),
      env: env(),
    });
    expect(out.exitCode).toBe(1);
    expect(out.diagnostic).toContain(text);
    expect(out.data).toMatchObject({ outcome: 'failed', cost_usd: null });
    count += 1;
    expect(records()).toHaveLength(count);
    expect(fx.ledger()).toBe(before);
  }
  const missing = createLauncher();
  const real = await runCommand(fx.cwd, schemas, args('codex'), {
    launcher: (call) => missing({ ...call, command: join(fx.cwd, 'no-such-binary') }),
    env: env(),
  });
  expect(real.data.failure).toBe('codex binary not found');
  const stuck = createLauncher(['-e', 'setInterval(()=>{},1000)', '--']);
  const timed = await runCommand(fx.cwd, schemas, [...args('codex'), '--timeout-minutes', '1'], {
    launcher: (call) => stuck({ ...call, command: process.execPath, timeoutMs: 300 }),
    env: env(),
  });
  expect(timed.data.failure).toContain('exceeded 1 minutes');
  expect(fx.ledger()).toBe(before);
});

it('AC7 refuses at the ceiling and blocks when a session crosses it', async () => {
  const packet = fx.assign('openai', '0.005');
  config(price);
  const first = await runCommand(fx.cwd, schemas, args('codex'), {
    ...fake(fx, packet),
    env: env(),
  });
  expect(first.data.cost_usd).toBe(0.004);
  expect(first.blocked).toBe(false);
  const crossing = await runCommand(fx.cwd, schemas, args('codex'), {
    ...fake(fx, packet),
    env: env(),
  });
  expect(crossing.blocked).toBe(true);
  expect(crossing.exitCode).toBe(1);
  const events = fx
    .ledger()
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));
  expect(events.at(-1)).toMatchObject({ to: 'blocked', failure: 'budget', ceiling_usd: 0.005 });
  const { calls, launcher } = fake(fx, packet);
  const before = fx.ledger();
  await expect(
    runCommand(fx.cwd, schemas, args('codex'), { launcher, env: env() }),
  ).rejects.toMatchObject({ exitCode: 1 });
  expect(calls).toHaveLength(0);
  expect(fx.ledger()).toBe(before);
});

it('passes the worktree git dirs and records the last agent message, cut to 2000 characters', async () => {
  const packet = fx.assign('openai');
  const message = (text: string) =>
    JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text } });
  const stdout = `${message('early')}\n${message('x'.repeat(2500))}\n${codexStream()}`;
  const { calls, launcher } = fake(fx, packet, { stdout });
  const out = await runCommand(fx.cwd, schemas, args('codex'), { launcher, env: env() });
  expect(out.exitCode).toBe(0);
  const given = calls[0]?.args ?? [];
  const dirs = given.flatMap((a, i) => (given[i - 1] === '--add-dir' ? [a] : []));
  expect(dirs).toContain(realpathSync(join(fx.cwd, '.git')));
  expect(dirs.some((d) => d.endsWith(`.git/worktrees/${spec}`))).toBe(true);
  expect(new Set(dirs).size).toBe(dirs.length);
  expect(records()[0]?.last_message).toBe('x'.repeat(2000));
});

it('records a null last message when codex sent none', async () => {
  const packet = fx.assign('openai');
  const { launcher } = fake(fx, packet);
  await runCommand(fx.cwd, schemas, args('codex'), { launcher, env: env() });
  expect(records()[0]?.last_message).toBeNull();
});
