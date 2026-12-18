import { spawn } from 'node:child_process';
import { createHash, generateKeyPairSync, type KeyObject, sign } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const factoryScript = fileURLToPath(new URL('../../../scripts/factory.ts', import.meta.url));
const cases: Array<{ dir: string; keyDir: string }> = [];

type Result = { code: number; stdout: string; stderr: string };

async function git(cwd: string, ...args: string[]): Promise<void> {
  const child = spawn('git', args, { cwd, stdio: 'ignore' });
  const code = await new Promise<number>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (status) => resolve(status ?? -1));
  });
  if (code !== 0) throw new Error(`git ${args.join(' ')} failed with exit ${code}`);
}

async function setup(armed = true) {
  const dir = await mkdtemp(join(tmpdir(), 'factory-spec010-'));
  const keyDir = await mkdtemp(join(tmpdir(), 'factory-spec010-key-'));
  cases.push({ dir, keyDir });
  await mkdir(join(dir, 'docs', 'specs'), { recursive: true });
  await mkdir(join(dir, 'scripts'), { recursive: true });
  await writeFile(
    join(dir, 'docs', 'specs', 'TEMPLATE.md'),
    await readFile(join(root, 'docs', 'specs', 'TEMPLATE.md')),
  );
  await writeFile(join(dir, 'models.yaml'), await readFile(join(root, 'models.yaml')));
  await writeFile(join(dir, 'factory.yaml'), 'armed: true\n');
  await writeFile(join(dir, '.gitignore'), '.factory/\ndocs/ledger/\n');
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const publicKeyPath = join(keyDir, 'owner-public.pem');
  await writeFile(publicKeyPath, publicKey.export({ type: 'spki', format: 'pem' }));
  const env = { ...process.env, FACTORY_OWNER_PUBLIC_KEY: publicKeyPath };
  await git(dir, 'init', '-q');
  await git(dir, 'config', 'user.name', 'Acceptance Fixture');
  await git(dir, 'config', 'user.email', 'fixture@example.invalid');
  const created = await call(dir, env, [
    'new',
    'SPEC-010',
    'owner-approval',
    '--title',
    'Owner approval fixture',
    '--milestone',
    'M2',
    '--issue',
    '13',
  ]);
  if (created.code !== 0) throw new Error(`factory new failed: ${created.stderr}`);
  const draftPath = join(dir, 'docs', 'specs', 'SPEC-010-owner-approval.md');
  let draft = await readFile(draftPath, 'utf8');
  draft = draft.replace('protected_paths: []', 'protected_paths: ["src/**"]');
  draft = draft.replace(
    /## Expected files[\s\S]*?\n## Non-goals/,
    '## Expected files\n\n- `src/**`, `README.md`\n\n## Non-goals',
  );
  draft = draft.replace(
    '{{Files, commands and schemas this spec adds or changes.}}',
    'The factory approval commands.',
  );
  await writeFile(draftPath, draft);
  await mkdir(join(dir, 'src'), { recursive: true });
  await writeFile(join(dir, 'src', 'placeholder.txt'), 'fixture\n');
  await git(dir, 'add', '.');
  await git(dir, 'commit', '-qm', 'test: create approval fixture');
  if (!armed) await writeFile(join(dir, 'factory.yaml'), 'armed: false\n');
  return { dir, keyDir, draftPath, privateKey, env };
}

async function call(
  cwd: string,
  env: NodeJS.ProcessEnv,
  args: string[],
  input?: string,
): Promise<Result> {
  const child = spawn(process.execPath, [factoryScript, ...args], {
    cwd,
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    stdout += chunk;
  });
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    stderr += chunk;
  });
  child.stdin.end(input);
  const { code } = await new Promise<{ code: number | null }>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (status) => resolve({ code: status }));
  });
  return { code: code ?? -1, stdout, stderr };
}

function tokenFor(challengeOutput: string, privateKey: KeyObject): string {
  const payload = challengeOutput.replace(/\n$/, '');
  const bytes = Buffer.from(payload);
  return `${bytes.toString('base64url')}.${sign(null, bytes, privateKey).toString('base64url')}`;
}

async function challenge(fixture: Awaited<ReturnType<typeof setup>>) {
  const result = await call(fixture.dir, fixture.env, ['challenge', 'SPEC-010']);
  expect(result.code).toBe(0);
  return { result, data: JSON.parse(result.stdout) as Record<string, unknown> };
}

async function approve(fixture: Awaited<ReturnType<typeof setup>>, token: string) {
  return call(fixture.dir, fixture.env, ['approve', 'SPEC-010'], `${token}\n`);
}

describe('SPEC-010 owner approval acceptance', () => {
  afterEach(async () => {
    await Promise.all(
      cases
        .splice(0)
        .flatMap(({ dir, keyDir }) => [
          rm(dir, { recursive: true, force: true }),
          rm(keyDir, { recursive: true, force: true }),
        ]),
    );
  });

  it('issues fresh challenges bound to the exact committed scope', async () => {
    const fixture = await setup();
    const a = await challenge(fixture);
    const b = await challenge(fixture);
    expect(a.data.schema).toBe('approval.v1');
    expect(a.data.spec).toBe('SPEC-010');
    expect(a.data.issue).toBe(13);
    expect(a.data.digest).toBe(
      createHash('sha256')
        .update(await readFile(fixture.draftPath))
        .digest('hex'),
    );
    expect(a.data.protected_paths).toEqual(['src/**']);
    expect(a.data.tip).toBe(b.data.tip);
    expect(a.data.nonce).not.toBe(b.data.nonce);
    expect(a.data.expires).toBeGreaterThan(Math.floor(Date.now() / 1000));
  }, 10_000);

  it('consumes a valid signed token once and binds approval to scope', async () => {
    const fixture = await setup();
    const { result, data } = await challenge(fixture);
    const approved = await approve(fixture, tokenFor(result.stdout, fixture.privateKey));
    expect(approved.code).toBe(0);
    expect(JSON.parse(approved.stdout).state).toBe('approved');
    const history = await readFile(join(fixture.dir, 'docs', 'ledger', 'SPEC-010.jsonl'), 'utf8');
    expect(history).toContain(data.digest);
    const replay = await approve(fixture, tokenFor(result.stdout, fixture.privateKey));
    expect(replay.code).not.toBe(0);
    expect(await readFile(join(fixture.dir, 'docs', 'ledger', 'SPEC-010.jsonl'), 'utf8')).toBe(
      history,
    );
  }, 10_000);

  it('rejects malformed, altered, and wrong-signer tokens without leaking them or changing history', async () => {
    const fixture = await setup();
    const { result } = await challenge(fixture);
    const before = await readFile(join(fixture.dir, 'docs', 'ledger', 'SPEC-010.jsonl'), 'utf8');
    const wrong = generateKeyPairSync('ed25519').privateKey;
    const alter = (change: (data: Record<string, unknown>) => void) => {
      const data = JSON.parse(result.stdout) as Record<string, unknown>;
      change(data);
      const payload = Buffer.from(JSON.stringify(data));
      return `${payload.toString('base64url')}.${sign(null, payload, fixture.privateKey).toString('base64url')}`;
    };
    const casesToTry = [
      'not-a-token',
      tokenFor(result.stdout, wrong),
      alter((data) => {
        data.spec = 'SPEC-011';
      }),
      alter((data) => {
        data.expires = 1;
      }),
      alter((data) => {
        data.protected_paths = ['src/private/**'];
      }),
      alter((data) => {
        data.tip = '0'.repeat(64);
      }),
    ];
    for (const badToken of casesToTry) {
      const failure = await approve(fixture, badToken);
      expect(failure.code).not.toBe(0);
      expect(`${failure.stdout}${failure.stderr}`).not.toContain(badToken);
      expect(await readFile(join(fixture.dir, 'docs', 'ledger', 'SPEC-010.jsonl'), 'utf8')).toBe(
        before,
      );
    }
  }, 10_000);

  it('refuses approval after scope bytes change', async () => {
    const fixture = await setup();
    const { result } = await challenge(fixture);
    const token = tokenFor(result.stdout, fixture.privateKey);
    await writeFile(fixture.draftPath, `${await readFile(fixture.draftPath, 'utf8')}\n`);
    const before = await readFile(join(fixture.dir, 'docs', 'ledger', 'SPEC-010.jsonl'), 'utf8');
    const failure = await approve(fixture, token);
    expect(failure.code).not.toBe(0);
    expect(await readFile(join(fixture.dir, 'docs', 'ledger', 'SPEC-010.jsonl'), 'utf8')).toBe(
      before,
    );
  }, 10_000);

  it('refuses workflow advancement and submission after approved scope drifts', async () => {
    const fixture = await setup();
    const { result } = await challenge(fixture);
    expect((await approve(fixture, tokenFor(result.stdout, fixture.privateKey))).code).toBe(0);
    const assignment = await call(fixture.dir, fixture.env, ['next', 'SPEC-010']);
    expect(assignment.code).toBe(0);
    const packet = JSON.parse(assignment.stdout) as Record<string, string>;
    const historyPath = join(fixture.dir, 'docs', 'ledger', 'SPEC-010.jsonl');
    const before = await readFile(historyPath, 'utf8');
    await writeFile(fixture.draftPath, `${await readFile(fixture.draftPath, 'utf8')}\n`);
    const next = await call(fixture.dir, fixture.env, ['next', 'SPEC-010']);
    expect(next.code).not.toBe(0);
    const resultPath = join(fixture.dir, String(packet.result_path));
    await mkdir(dirname(resultPath), { recursive: true });
    await writeFile(
      resultPath,
      JSON.stringify({
        schema: 'result.v1',
        spec: 'SPEC-010',
        role: 'implementer',
        model: packet.model,
        head_sha: packet.base_sha,
        status: 'READY',
        deviations: [],
        tool: 'acceptance fixture',
        started_at: new Date().toISOString(),
        duration_ms: 1,
        files: [],
        gates: [],
      }),
    );
    const submit = await call(fixture.dir, fixture.env, ['submit', 'SPEC-010']);
    expect(submit.code).not.toBe(0);
    expect(await readFile(historyPath, 'utf8')).toBe(before);
  }, 10_000);

  it('allows only one concurrent consumer of the same challenge', async () => {
    const fixture = await setup();
    const { result } = await challenge(fixture);
    const token = tokenFor(result.stdout, fixture.privateKey);
    const [first, second] = await Promise.all([approve(fixture, token), approve(fixture, token)]);
    expect([first.code, second.code].filter((code) => code === 0)).toHaveLength(1);
    const history = await readFile(join(fixture.dir, 'docs', 'ledger', 'SPEC-010.jsonl'), 'utf8');
    expect(history.split('\n').filter((line) => line.includes('"to":"approved"'))).toHaveLength(1);
    const third = await approve(fixture, token);
    expect(third.code).not.toBe(0);
  }, 10_000);

  it('refuses when disarmed without changing history or printing the token', async () => {
    const fixture = await setup(false);
    const { result } = await challenge(fixture);
    const token = tokenFor(result.stdout, fixture.privateKey);
    const before = await readFile(join(fixture.dir, 'docs', 'ledger', 'SPEC-010.jsonl'), 'utf8');
    const refused = await approve(fixture, token);
    expect(refused.code).not.toBe(0);
    expect(`${refused.stdout}${refused.stderr}`).not.toContain(token);
    expect(await readFile(join(fixture.dir, 'docs', 'ledger', 'SPEC-010.jsonl'), 'utf8')).toBe(
      before,
    );
  }, 10_000);

  it('fails closed when the trusted public key is missing', async () => {
    const fixture = await setup();
    const { result } = await challenge(fixture);
    const token = tokenFor(result.stdout, fixture.privateKey);
    const before = await readFile(join(fixture.dir, 'docs', 'ledger', 'SPEC-010.jsonl'), 'utf8');
    const env: NodeJS.ProcessEnv = { ...fixture.env };
    delete env.FACTORY_OWNER_PUBLIC_KEY;
    const refused = await call(fixture.dir, env, ['approve', 'SPEC-010'], `${token}\n`);
    expect(refused.code).not.toBe(0);
    expect(`${refused.stdout}${refused.stderr}`).not.toContain(token);
    expect(await readFile(join(fixture.dir, 'docs', 'ledger', 'SPEC-010.jsonl'), 'utf8')).toBe(
      before,
    );
  }, 10_000);
});
