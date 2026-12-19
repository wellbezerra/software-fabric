import type { ClaudeSettings, Packet } from './types.ts';

const DENIED = [
  'Read(./.env*)',
  'Read(**/.env*)',
  'Edit(**/.env*)',
  'Write(**/.env*)',
  'Bash(git push:*)',
  'Bash(gh:*)',
  'Bash(curl:*)',
  'Bash(wget:*)',
  'Bash(git add -f:*)',
  'Bash(git add --force:*)',
  // Force in other flag positions; the post-session write-path check is the real enforcement.
  ...['-A', '--all', '.', '-u', '--update'].flatMap((flag) => [
    `Bash(git add ${flag} -f:*)`,
    `Bash(git add ${flag} --force:*)`,
  ]),
  'Bash(git add -Af:*)',
  'Bash(git add -fA:*)',
  'Bash(git add -fu:*)',
  'Bash(git add -uf:*)',
  'WebFetch',
  'WebSearch',
];
const ALLOWED_TOOLS = [
  'Read',
  'Glob',
  'Grep',
  'Bash(git status:*)',
  'Bash(git diff:*)',
  'Bash(git log:*)',
  'Bash(git add:*)',
  'Bash(git commit:*)',
  'Bash(npm run:*)',
  'Bash(node:*)',
];

/**
 * Builds the Claude Code settings for one run. Edits and writes are allowed only inside the
 * packet `writes` globs (relative to the worktree) and the absolute result file; `.env*` reads,
 * `git push`, `gh` and network fetch tools are denied. `helper` is the `otelHeadersHelper`
 * command, or null when telemetry is off.
 */
export function buildSettings(
  packet: Packet,
  resultFile: string,
  helper: string | null,
): ClaudeSettings {
  // `./` resolves against the session cwd, which is the worktree.
  const edits = [...packet.writes.map((glob) => `./${glob}`), `/${resultFile}`];
  const settings: ClaudeSettings = {
    // The OS sandbox enforces the deny rules for node, npm and anything they spawn; with no
    // allowed domains a push or fetch fails at the network level.
    sandbox: {
      enabled: true,
      failIfUnavailable: true,
      allowUnsandboxedCommands: false,
      autoAllowBashIfSandboxed: true,
      network: { allowedDomains: [] },
    },
    permissions: {
      allow: [...edits.flatMap((glob) => [`Edit(${glob})`, `Write(${glob})`]), ...ALLOWED_TOOLS],
      deny: DENIED,
    },
  };
  if (helper !== null) settings.otelHeadersHelper = helper;
  return settings;
}

/**
 * Builds the prompt: the role skill body first, then the packet data (spec path, role, reads,
 * writes and result path).
 */
export function buildPrompt(packet: Packet, resultFile: string, skillBody: string): string {
  const list = (items: string[]) => (items.length > 0 ? items.map((i) => `- ${i}`) : ['- (none)']);
  return [
    skillBody.trimEnd(),
    '',
    '---',
    `Role: ${packet.role}`,
    `Spec: ${packet.reads[0] ?? packet.spec}`,
    'Reads:',
    ...list(packet.reads),
    'Writes:',
    ...list(packet.writes),
    `Result path: ${packet.result_path}`,
    `Write the result.v1 JSON to ${resultFile}`,
  ].join('\n');
}

/** Builds the `claude` arguments. The prompt travels in `-p`, the model comes from the packet. */
export function buildArgs(packet: Packet, prompt: string, settingsFile: string): string[] {
  return [
    '-p',
    prompt,
    '--model',
    packet.model,
    '--output-format',
    'json',
    '--permission-mode',
    'dontAsk',
    '--settings',
    settingsFile,
  ];
}
