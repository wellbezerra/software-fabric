import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const VERSION_USAGE = 'usage: factory.ts version';

export interface VersionResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

function refuse(exitCode: number, stderr: string): VersionResult {
  return { exitCode, stdout: '', stderr };
}

/** Prints the package name and version of `root/package.json` as one JSON line. Writes nothing. */
export function versionCommand(root: string, args: string[]): VersionResult {
  if (args.length > 0) {
    return refuse(2, `unexpected argument: ${args[0]}\n${VERSION_USAGE}`);
  }
  const file = join(root, 'package.json');
  let doc: unknown;
  try {
    doc = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return refuse(1, `package.json: cannot read file (${code ?? 'invalid JSON'})`);
  }
  const fields = (typeof doc === 'object' && doc !== null ? doc : {}) as Record<string, unknown>;
  for (const key of ['name', 'version']) {
    if (typeof fields[key] !== 'string') {
      return refuse(1, `package.json: missing string ${key}`);
    }
  }
  const { name, version } = fields as { name: string; version: string };
  return { exitCode: 0, stdout: `${JSON.stringify({ name, version })}\n`, stderr: '' };
}
