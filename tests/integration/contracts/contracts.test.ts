import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const examples = `${root}schemas/examples/`;
const tmp = mkdtempSync(join(tmpdir(), 'sf-contracts-'));

function validate(...files: string[]) {
  const r = spawnSync('node', [join(root, 'scripts/factory.ts'), 'validate', ...files], {
    cwd: root,
    encoding: 'utf8',
  });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

/** Writes a modified copy of an example and validates it. */
function variant(name: string, change: (d: Record<string, unknown>) => void) {
  const doc = JSON.parse(readFileSync(`${examples}${name}`, 'utf8')) as Record<string, unknown>;
  change(doc);
  const file = join(tmp, `${Math.random().toString(36).slice(2)}.json`);
  writeFileSync(file, JSON.stringify(doc));
  return { file, ...validate(file) };
}

describe('factory validate', () => {
  it('accepts every example silently', () => {
    const r = validate(
      ...[
        'packet',
        'result-implementer',
        'result-validator',
        'result-reviewer',
        'result-pr-reviewer',
      ].map((n) => `${examples}${n}.json`),
      `${examples}ledger.jsonl`,
    );
    expect([r.code, r.out, r.err]).toEqual([0, '', '']);
  });

  it('names the extra, missing and out-of-enum fields', () => {
    const a = variant('result-implementer.json', (d) => {
      d.extra = 1;
    });
    const b = variant('result-implementer.json', (d) => {
      delete d.model;
    });
    const c = variant('result-implementer.json', (d) => {
      d.status = 'DONE';
    });
    for (const [r, field] of [
      [a, 'extra'],
      [b, 'model'],
      [c, 'status'],
    ] as const) {
      expect(r.code).toBe(1);
      expect(r.out.trim().split('\n')).toHaveLength(1);
      expect(r.out).toContain(r.file);
      expect(r.out).toContain(field);
    }
  });

  it.each([
    [
      'validated with a fail',
      (d: Record<string, unknown>) => {
        d.verdict = 'VALIDATED';
      },
    ],
    [
      'fail without evidence',
      (d: Record<string, unknown>) => {
        delete ((d.criteria as Record<string, unknown>[])[1] as Record<string, unknown>).evidence;
      },
    ],
    [
      'deferred without reason',
      (d: Record<string, unknown>) => {
        delete ((d.criteria as Record<string, unknown>[])[2] as Record<string, unknown>).reason;
      },
    ],
    [
      'rejected with all pass',
      (d: Record<string, unknown>) => {
        d.criteria = [{ id: 'AC1', status: 'pass', duration_ms: 1 }];
      },
    ],
  ])('refuses a validator result: %s', (_n, change) => {
    const r = variant('result-validator.json', change);
    expect(r.code).toBe(1);
    expect(r.out).not.toBe('');
  });

  it.each([
    [
      'result-reviewer.json',
      (d: Record<string, unknown>) => {
        d.findings = [{ file: 'a', line: 1, severity: 'blocker', problem: 'p' }];
      },
    ],
    [
      'result-reviewer.json',
      (d: Record<string, unknown>) => {
        d.verdict = 'CHANGES_REQUESTED';
        d.findings = [];
      },
    ],
    [
      'result-pr-reviewer.json',
      (d: Record<string, unknown>) => {
        delete d.pr;
      },
    ],
    [
      'result-implementer.json',
      (d: Record<string, unknown>) => {
        d.gates = [{ name: 'lint', status: 'fail' }];
      },
    ],
    [
      'result-implementer.json',
      (d: Record<string, unknown>) => {
        d.status = 'BLOCKED';
      },
    ],
    [
      'packet.json',
      (d: Record<string, unknown>) => {
        d.role = 'maintainer';
      },
    ],
    [
      'packet.json',
      (d: Record<string, unknown>) => {
        delete d.result_path;
      },
    ],
  ])('refuses %s with a broken rule', (name, change) => {
    expect(variant(name, change).code).toBe(1);
  });

  it('checks ledger lines one by one', () => {
    const lines = readFileSync(`${examples}ledger.jsonl`, 'utf8').trim().split('\n');
    const file = join(tmp, 'bad.jsonl');
    writeFileSync(
      file,
      [
        lines[0],
        lines[1]?.replace('"approved"', '"shipped"'),
        lines[2]?.replace(/"prev":"[0-9a-f]+"/, '"prev":"0123456789"'),
      ].join('\n'),
    );
    const r = validate(file);
    expect(r.code).toBe(1);
    const prefixes = new Set(
      r.out
        .trim()
        .split('\n')
        .map((l) => l.split(' ')[0]),
    );
    expect(prefixes).toEqual(new Set([`${file}:2`, `${file}:3`]));
  });

  it('works from a checkout path with a space', () => {
    const copy = join(mkdtempSync(join(tmpdir(), 'sf space ')), 'repo');
    for (const d of ['scripts', 'src', 'schemas'])
      cpSync(join(root, d), join(copy, d), { recursive: true });
    symlinkSync(join(root, 'node_modules'), join(copy, 'node_modules'), 'dir');
    writeFileSync(join(copy, 'package.json'), '{"type":"module"}');
    const r = spawnSync(
      'node',
      [
        'scripts/factory.ts',
        'validate',
        'schemas/examples/packet.json',
        'schemas/examples/ledger.jsonl',
      ],
      { cwd: copy, encoding: 'utf8' },
    );
    expect([r.status, r.stdout, r.stderr]).toEqual([0, '', '']);
  });

  it('handles usage errors and broken input', () => {
    const bad = join(tmp, 'bad.json');
    writeFileSync(bad, '{nope');
    const unknown = join(tmp, 'unknown.json');
    writeFileSync(unknown, '{"schema":"unknown.v1"}');
    expect(validate().code).toBe(2);
    expect(validate(join(tmp, 'missing.json')).code).toBe(2);
    expect(validate(bad).code).toBe(1);
    expect(validate(unknown).code).toBe(1);
  });
});
