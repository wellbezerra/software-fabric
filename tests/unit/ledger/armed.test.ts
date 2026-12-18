import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { transition } from '../../../src/ledger/index.ts';

it.each(['armed: false\n', 'armed: "true"\n', 'armed: 1\n', '{}\n', 'armed: [\n'])(
  'refuses a genesis transition for config %j before creating ledger paths',
  (config) => {
    const cwd = mkdtempSync(join(tmpdir(), 'sf-ledger-disarmed-'));
    try {
      writeFileSync(join(cwd, 'factory.yaml'), config);
      expect(() =>
        transition(cwd, { spec: 'SPEC-008', issue: 11, prev: null, to: 'draft' }),
      ).toThrow(/armed|factory\.yaml/i);
      expect(readdirSync(cwd)).toEqual(['factory.yaml']);
    } finally {
      rmSync(cwd, { force: true, recursive: true });
    }
  },
);
