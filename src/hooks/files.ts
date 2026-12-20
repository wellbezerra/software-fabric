// Pure checks on the files of a commit: branch, size, secret files, secret text, suppressions.

export const MAX_FILE_BYTES = 20480;
export const PROTECTED_BRANCHES: readonly string[] = ['main', 'develop'];

export interface StagedFile {
  path: string;
  size: number;
  /** Text content, or null for binary files. */
  content: string | null;
}

/** Built from parts so this file does not trip its own scanner. */
const SECRET_PATTERNS: ReadonlyArray<{ name: string; re: RegExp }> = [
  { name: 'private key', re: new RegExp(`-----BEGIN [A-Z ]*${'PRIVATE'} KEY-----`) },
  { name: 'GitHub token', re: new RegExp(`\\bgh[pousr]${'_'}[A-Za-z0-9]{36,}\\b`) },
  { name: 'GitHub token', re: new RegExp(`\\bgithub${'_pat_'}[A-Za-z0-9_]{22,}`) },
  { name: 'Anthropic key', re: new RegExp(`\\bsk${'-ant-'}[A-Za-z0-9_-]{20,}`) },
  { name: 'AWS access key', re: new RegExp(`\\bAK${'IA'}[0-9A-Z]{16}\\b`) },
  {
    name: 'hard-coded credential',
    re: /\b(?:password|passwd|secret|api[_-]?key)\b\s*[:=]\s*['"][^'"\s]{8,}['"]/i,
  },
];

const SUPPRESSIONS = ['biome' + '-ignore', '@ts-' + 'nocheck'];
const CODE_FILE = /\.(?:ts|tsx|js|mjs)$/;

/** Names of the secret patterns found in a text, each once. */
export function findSecrets(text: string): string[] {
  return [...new Set(SECRET_PATTERNS.filter((p) => p.re.test(text)).map((p) => p.name))];
}

export function checkBranch(branch: string | null): string[] {
  if (branch !== null && PROTECTED_BRANCHES.includes(branch)) {
    return [`never commit on ${branch}; create a branch first`];
  }
  return [];
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

/**
 * Only the factory writes checkpoints: a staged `docs/checkpoints/SPEC-NNN.json` must equal the
 * projection of the verified ledger or of one of its prefixes (a checkout whose ledger moved ahead keeps
 * the checkpoint of an earlier transition). `expected` returns those texts, or null when none can be derived.
 */
export function checkCheckpoints(
  files: readonly StagedFile[],
  expected: (spec: string) => readonly string[] | null,
): string[] {
  const problems: string[] = [];
  for (const file of files) {
    const spec = /^docs\/checkpoints\/(SPEC-\d{3})\.json$/.exec(file.path)?.[1];
    if (!spec) {
      if (file.path.startsWith('docs/checkpoints/'))
        problems.push(`${file.path}: only the factory writes checkpoints`);
      continue;
    }
    const want = expected(spec);
    if (want === null) problems.push(`${file.path}: no verified ledger to derive it from`);
    else if (file.content === null || !want.includes(file.content))
      problems.push(`${file.path}: differs from the verified ledger; only the factory writes it`);
  }
  return problems;
}

export function checkFiles(files: readonly StagedFile[]): string[] {
  const problems: string[] = [];
  for (const file of files) {
    const name = baseName(file.path);
    if (name.startsWith('.env') && name !== '.env.example') {
      problems.push(`${file.path}: .env files are never committed`);
      continue;
    }
    if (file.size > MAX_FILE_BYTES && name !== 'package-lock.json') {
      problems.push(`${file.path}: ${file.size} bytes, above the ${MAX_FILE_BYTES}-byte limit`);
    }
    if (file.content === null) continue;
    const secrets = findSecrets(file.content);
    if (secrets.length > 0) {
      problems.push(`${file.path}: looks like a secret (${secrets.join(', ')})`);
    }
    if (CODE_FILE.test(file.path)) {
      const lines = file.content.split('\n');
      lines.forEach((line, index) => {
        const found = SUPPRESSIONS.find((s) => line.includes(s));
        if (found) problems.push(`${file.path}:${index + 1}: lint suppression (${found})`);
      });
    }
  }
  return problems;
}
