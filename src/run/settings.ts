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
 * writes, assigned model and result path).
 */
export function buildPrompt(
  packet: Packet,
  resultFile: string,
  skillBody: string,
  pr?: number,
): string {
  const list = (items: string[]) => (items.length > 0 ? items.map((i) => `- ${i}`) : ['- (none)']);
  const lines = [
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
    `Copy this field exactly into result.v1, without aliases: "model": ${JSON.stringify(packet.model)}`,
    `Write the result.v1 JSON to ${resultFile}`,
  ];
  if (pr !== undefined) lines.push(`Pull request: #${pr}`);
  if (packet.recover) lines.push('', ...recoverySection(packet.recover, packet.spec));
  if (packet.update) lines.push('', ...updateSection(packet.update, packet.base_sha, packet.spec));
  return lines.join('\n');
}

/** The Update section of the prompt: the merge of develop this session must deliver. */
function updateSection(
  update: NonNullable<Packet['update']>,
  base: string,
  spec: string,
): string[] {
  return [
    'Update:',
    `Develop ${update.develop_sha} conflicts with this spec branch (HEAD ${base}). The factory already started the merge: it is in progress with conflict markers in these files:`,
    ...update.files.map((file) => `- ${file}`),
    `Task: resolve only those files, run git add on them, run npm run gate:fast, then commit once with the subject chore(${spec}): merge develop into the spec branch and report READY. To delete a listed file, run git rm --cached on it. Do not change any other path and do not touch tests/acceptance/. If a wider fix is needed, commit nothing and report BLOCKED with the reason in notes. The factory undoes the merge when nothing is delivered.`,
  ];
}

/** The Recovery section of the prompt: what a recovery session must deliver. */
function recoverySection(recover: NonNullable<Packet['recover']>, spec: string): string[] {
  if (recover === 'test')
    return [
      'Recovery:',
      'The earlier acceptance tests of this spec were rejected as a test bug. Write your own acceptance suite from the spec alone under the packet writes, replacing the earlier files there (you may delete or rewrite them); do not reuse the earlier suite as is. Commit it, then run it once and record that first run. A delivery that leaves HEAD unchanged is refused.',
    ];
  return [
    'Recovery:',
    `The earlier delivery was rejected. The last event of the spec's ledger (docs/ledger/${spec}.jsonl) names the failed criteria and gate. Fix the implementation within the packet writes; do not change the acceptance suite.`,
  ];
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
