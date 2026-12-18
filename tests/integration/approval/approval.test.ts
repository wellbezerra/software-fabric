import { execFileSync, spawnSync } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { transition, verify } from '../../../src/ledger/index.ts';

const source = fileURLToPath(new URL('../../../', import.meta.url));
const spec = 'SPEC-010';

it('consumes an external signature and refuses workflow advancement after byte drift', () => {
  const temp = mkdtempSync(join(tmpdir(), 'factory-approval-'));
  const cwd = join(temp, 'checkout');
  const path = join(cwd, 'docs/specs', `${spec}-test.md`);
  const keyPath = join(temp, 'owner.pem');
  const cli = (command: string, input?: string) =>
    spawnSync(process.execPath, [join(source, 'scripts/factory.ts'), command, spec], {
      cwd,
      input,
      encoding: 'utf8',
      env: { ...process.env, FACTORY_OWNER_PUBLIC_KEY: keyPath },
    });
  try {
    mkdirSync(join(cwd, 'docs/specs'), { recursive: true });
    const bytes = readFileSync(join(source, 'docs/specs/SPEC-010-owner-approval.md'));
    writeFileSync(path, bytes);
    writeFileSync(join(cwd, 'factory.yaml'), 'armed: true\n');
    writeFileSync(join(cwd, 'models.yaml'), readFileSync(join(source, 'models.yaml')));
    execFileSync('git', ['init', '-q'], { cwd });
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=fixture@example.test',
        'commit',
        '--allow-empty',
        '-qm',
        'initial',
      ],
      { cwd },
    );
    transition(cwd, { spec, issue: 13, prev: null, to: 'draft' });

    const offered = cli('challenge');
    expect(offered.status, offered.stderr).toBe(0);
    const payload = Buffer.from(offered.stdout.trimEnd());
    const pair = generateKeyPairSync('ed25519');
    writeFileSync(keyPath, pair.publicKey.export({ type: 'spki', format: 'pem' }));
    const signature = sign(null, payload, pair.privateKey).toString('base64url');
    const token = `${payload.toString('base64url')}.${signature}\n`;
    const approved = cli('approve', token);
    expect(approved.status, approved.stderr).toBe(0);
    expect(JSON.parse(approved.stdout).state).toBe('approved');
    expect(cli('approve', token).status).toBe(1);
    expect(verify(cwd, spec).filter((event) => event.to === 'approved')).toHaveLength(1);
    const assignment = cli('next');
    expect(assignment.status, assignment.stderr).toBe(0);

    writeFileSync(path, Buffer.concat([bytes, Buffer.from('\n')]));
    const refused = cli('submit');
    expect(refused.status, refused.stderr).toBe(1);
    expect(refused.stderr).toContain('approved scope');
    expect(verify(cwd, spec).at(-1)?.to).toBe('implementing');
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
