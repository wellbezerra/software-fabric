import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const VERSION_USAGE = 'usage: factory.ts version';

export interface VersionResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export function versionCommand(root: string, args: string[]): VersionResult {
  const [extra] = args;
  if (extra !== undefined) {
    return {
      stdout: '',
      stderr: `unexpected argument: ${extra}\n${VERSION_USAGE}\n`,
      exitCode: 2,
    };
  }
  const fail = (problem: string): VersionResult => ({
    stdout: '',
    stderr: `package.json: ${problem}\n`,
    exitCode: 1,
  });
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return fail(code ? `cannot read file (${code})` : 'invalid JSON');
  }
  const doc = (typeof parsed === 'object' && parsed !== null ? parsed : {}) as Record<
    string,
    unknown
  >;
  for (const key of ['name', 'version']) {
    if (typeof doc[key] !== 'string') return fail(`missing string ${key}`);
  }
  return {
    stdout: `${JSON.stringify({ name: doc.name, version: doc.version })}\n`,
    stderr: '',
    exitCode: 0,
  };
}
