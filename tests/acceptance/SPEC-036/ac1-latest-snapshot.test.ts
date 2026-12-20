import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import { checkpointRel, repoRoot, runContext, runFactory, specId } from './support.ts';

// ajv-formats is CommonJS; its default export is the plugin function at runtime.
const addFormats = addFormatsModule as unknown as (ajv: Ajv2020) => unknown;

const schema = JSON.parse(
  readFileSync(join(repoRoot, 'schemas/checkpoint.v1.json'), 'utf8'),
) as object;

function loadCheckpoint(): Record<string, unknown> {
  return JSON.parse(readFileSync(join(repoRoot, checkpointRel), 'utf8')) as Record<string, unknown>;
}

describe('AC1: latest verified snapshot', () => {
  it('writes a checkpoint that validates against checkpoint.v1', () => {
    const ajv = new Ajv2020({ allErrors: true });
    addFormats(ajv);
    const validate = ajv.compile(schema);
    const checkpoint = loadCheckpoint();
    expect(validate(checkpoint), JSON.stringify(validate.errors)).toBe(true);
  });

  it('projects the same spec, issue, state, tip and round as factory status', () => {
    const checkpoint = loadCheckpoint();
    const status = JSON.parse(runFactory(['status', specId]).stdout) as Record<string, unknown>;
    expect(checkpoint.spec).toBe(status.spec);
    expect(checkpoint.issue).toBe(status.issue);
    expect(checkpoint.state).toBe(status.state);
    expect(checkpoint.tip).toBe(status.tip);
    expect(checkpoint.round).toBe(status.round);
  });

  it('matches the verified projection that context derives from the ledger', () => {
    const checkpoint = loadCheckpoint();
    const derived = JSON.parse(runContext([specId]).stdout) as Record<string, unknown>;
    expect(checkpoint).toEqual(derived);
  });
});
