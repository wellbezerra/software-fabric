// Pure checks on a commit message: Conventional Commits header and AI attribution.

export const COMMIT_TYPES = [
  'feat',
  'fix',
  'docs',
  'test',
  'chore',
  'refactor',
  'perf',
  'ci',
  'build',
  'revert',
  'style',
] as const;

export const MAX_HEADER_LENGTH = 100;

const HEADER = new RegExp(`^(?:${COMMIT_TYPES.join('|')})(?:\\([A-Za-z0-9._-]+\\))?!?: \\S`);
const GIT_GENERATED = /^(?:Merge |Revert "|fixup! |squash! )/;
const AI_NAMES = '(?:claude|anthropic|codex|openai|copilot|gpt|gemini|cursor)';
const AI_COAUTHOR = new RegExp(`^co-authored-by:.*${AI_NAMES}`, 'i');
const AI_GENERATED = new RegExp(`generated with\\b.*${AI_NAMES}`, 'i');

export function checkMessage(raw: string): string[] {
  const lines = raw
    .split('\n')
    .map((line) => line.replace(/\r$/, ''))
    .filter((line) => !line.startsWith('#'));
  const header = (lines.find((line) => line.trim() !== '') ?? '').trimEnd();
  const problems: string[] = [];
  if (header === '') {
    problems.push('commit message: the header is empty');
  } else if (!GIT_GENERATED.test(header)) {
    if (!HEADER.test(header)) {
      problems.push(
        `commit message header: "${header}" must be type(scope)!: subject, with type one of ${COMMIT_TYPES.join(', ')}`,
      );
    } else if (header.length > MAX_HEADER_LENGTH) {
      problems.push(
        `commit message header: ${header.length} characters, above the ${MAX_HEADER_LENGTH}-character limit`,
      );
    }
  }
  for (const line of lines) {
    if (AI_COAUTHOR.test(line) || AI_GENERATED.test(line) || line.startsWith('🤖')) {
      problems.push(`commit message: AI attribution is not allowed ("${line.trim()}")`);
    }
  }
  return problems;
}
