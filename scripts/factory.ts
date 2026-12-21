// node scripts/factory.ts challenge SPEC-NNN
// node scripts/factory.ts approve SPEC-NNN
// node scripts/factory.ts sync SPEC-NNN
// node scripts/factory.ts budget SPEC-NNN
// node scripts/factory.ts raise-challenge SPEC-NNN --usd N
// node scripts/factory.ts raise SPEC-NNN
// node scripts/factory.ts run <role> SPEC-NNN --tool <claude|codex> [--timeout-minutes N] [--pr N]
// node scripts/factory.ts next SPEC-NNN [--rail <rail>] [--recover test|implementation [--escalate]]
// node scripts/factory.ts drive SPEC-NNN [--rail <role>=<rail>]...
// node scripts/factory.ts release prepare|finalize vX.Y.Z
// node scripts/factory.ts version
// node scripts/factory.ts context SPEC-NNN [--fields field,field]
// node scripts/factory.ts ledger verify SPEC-NNN
// node scripts/factory.ts validate <file>...
// node scripts/factory.ts check [<file>...]
// node scripts/factory.ts models check [--file <path>]
// node scripts/factory.ts models get <role> [--rail <rail>]
// node scripts/factory.ts skills check [--dir <path>]
// node scripts/factory.ts independence <implementer-result> <other-result>...

import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  type BudgetReport,
  budgetCommand,
  estimatedWarning,
  raise,
  raiseChallenge,
} from '../src/budget/index.ts';
import { contextCommand } from '../src/checkpoint/context.ts';
import { loadSchemas, validateText } from '../src/contracts/index.ts';
import { driveCommand } from '../src/drive/index.ts';
import { LedgerError, verify } from '../src/ledger/index.ts';
import {
  checkModelsText,
  checkResultIndependence,
  getModel,
  type ModelResult,
} from '../src/models/index.ts';
import { releaseCommand } from '../src/release/command.ts';
import { runCommand } from '../src/run/index.ts';
import { checkSkills, formatProblem } from '../src/skills/index.ts';
import { checkSpec } from '../src/specs/index.ts';
import { versionCommand } from '../src/version/index.ts';
import { deliveryCommand } from '../src/workflow/delivery.ts';
import { workflow } from '../src/workflow/index.ts';
import { projectCommand, syncAfterTransition } from '../src/workflow/project.ts';

const schemaDir = fileURLToPath(new URL('../schemas/', import.meta.url));

function readOrExit(file: string): string {
  try {
    return readFileSync(file, 'utf8');
  } catch (e) {
    console.error(`${file}: cannot read file (${(e as NodeJS.ErrnoException).code})`);
    process.exit(2);
  }
}

function flag(args: string[], name: string): string | null | undefined {
  const at = args.indexOf(name);
  if (at < 0) return undefined;
  const v = args[at + 1];
  return v === undefined ? null : v;
}

function modelsCommand(args: string[]): void {
  const [sub, ...rest] = args;
  const usage = 'usage: factory.ts models check [--file <path>] | get <role> [--rail <rail>]';
  if (sub !== 'check' && sub !== 'get') {
    console.error(usage);
    process.exit(2);
  }
  const file = flag(rest, '--file');
  const rail = flag(rest, '--rail');
  if (file === null || rail === null) {
    console.error(usage);
    process.exit(2);
  }
  const path = file ?? 'models.yaml';
  const { doc, problems } = checkModelsText(loadSchemas(schemaDir), path, readOrExit(path));
  if (sub === 'check') {
    for (const line of problems) console.log(line);
    process.exit(problems.length > 0 ? 1 : 0);
  }
  const role = rest.find(
    (a, i) => !a.startsWith('--') && rest[i - 1] !== '--rail' && rest[i - 1] !== '--file',
  );
  if (!role) {
    console.error(usage);
    process.exit(2);
  }
  if (!doc) {
    for (const line of problems) console.log(line);
    process.exit(1);
  }
  const model = getModel(doc, role, rail);
  if (model === null) {
    console.error(`unknown role "${role}" or rail "${rail ?? doc.default_rail}"`);
    process.exit(2);
  }
  console.log(model);
  process.exit(0);
}

function skillsCommand(args: string[]): never {
  const usage = 'usage: factory.ts skills check [--dir <path>]';
  const refuse = (problem: string): never => {
    console.error(`${problem}\n${usage}`);
    process.exit(2);
  };
  const [sub, ...rest] = args;
  if (sub === undefined) refuse('missing subcommand');
  if (sub !== 'check') refuse(`unknown subcommand: ${sub}`);
  let dir = 'skills';
  for (let i = 0; i < rest.length; i++) {
    const item = rest[i] as string;
    if (item === '--dir') {
      const value = rest[i + 1];
      if (value === undefined || value.startsWith('--')) refuse('--dir needs a path');
      dir = value as string;
      i++;
    } else if (item.startsWith('--')) refuse(`unknown option: ${item}`);
    else refuse(`unexpected argument: ${item}`);
  }
  const problems = checkSkills(dir);
  for (const problem of problems) console.error(formatProblem(problem));
  process.exit(problems.length > 0 ? 1 : 0);
}

function independenceCommand(args: string[]): void {
  if (args.length < 2) {
    console.error('usage: factory.ts independence <implementer-result> <other-result>...');
    process.exit(2);
  }
  const schemas = loadSchemas(schemaDir);
  const load = (file: string): ModelResult => {
    const text = readOrExit(file);
    const found = validateText(schemas, file, text);
    if (found.length > 0) {
      for (const line of found) console.log(line);
      process.exit(1);
    }
    return JSON.parse(text) as ModelResult;
  };
  const [first, ...others] = args as [string, ...string[]];
  const implementer = load(first);
  let problems = 0;
  for (const file of others) {
    for (const line of checkResultIndependence(implementer, load(file), file)) {
      console.log(line);
      problems++;
    }
  }
  process.exit(problems > 0 ? 1 : 0);
}

function ledgerCommand(args: string[]): never {
  const [sub, spec] = args;
  if (sub !== 'verify' || !spec || !/^SPEC-\d{3}$/.test(spec) || args.length !== 2) {
    console.error('usage: factory.ts ledger verify SPEC-NNN');
    process.exit(2);
  }
  try {
    verify(process.cwd(), spec);
    process.exit(0);
  } catch (error) {
    console.error((error as Error).message);
    process.exit(error instanceof LedgerError ? error.exitCode : 2);
  }
}

const [command, ...args] = process.argv.slice(2);
const token = process.env.GITHUB_APP_TOKEN;
delete process.env.GITHUB_APP_TOKEN;
if (command === 'sync') {
  try {
    const data = await projectCommand(
      process.cwd(),
      loadSchemas(schemaDir),
      args,
      undefined,
      token,
    );
    process.stdout.write(`${JSON.stringify(data)}\n`, () => process.exit(0));
  } catch (error) {
    console.error((error as Error).message);
    process.exit(error instanceof LedgerError && error.message.startsWith('usage:') ? 2 : 1);
  }
} else if (command === 'release') {
  try {
    const data = await releaseCommand(process.cwd(), args, { token });
    process.stdout.write(`${JSON.stringify(data)}\n`, () => process.exit(0));
  } catch (error) {
    console.error((error as Error).message);
    process.exit(error instanceof LedgerError ? error.exitCode : 1);
  }
} else if (command === 'run') {
  try {
    const schemas = loadSchemas(schemaDir);
    const { data, exitCode, diagnostic, blocked } = await runCommand(process.cwd(), schemas, args);
    if (diagnostic) console.error(diagnostic);
    const syncExit = blocked
      ? await syncAfterTransition(process.cwd(), schemas, args[1] ?? '', token)
      : 0;
    process.stdout.write(`${JSON.stringify(data)}\n`, () => process.exit(exitCode || syncExit));
  } catch (error) {
    console.error((error as Error).message);
    process.exit(error instanceof LedgerError ? error.exitCode : 1);
  }
} else if (command === 'drive') {
  try {
    const { exitCode } = await driveCommand(process.cwd(), loadSchemas(schemaDir), args, { token });
    process.stdout.write('', () => process.exit(exitCode));
  } catch (error) {
    console.error((error as Error).message);
    process.exit(error instanceof LedgerError ? error.exitCode : 1);
  }
} else if (command === 'context') {
  try {
    const text = contextCommand(process.cwd(), args);
    process.stdout.write(text, () => process.exit(0));
  } catch (error) {
    console.error((error as Error).message);
    process.exit(error instanceof LedgerError ? error.exitCode : 1);
  }
} else if (command === 'version') {
  const { exitCode, stdout, stderr } = versionCommand(process.cwd(), args);
  if (stderr) console.error(stderr);
  process.stdout.write(stdout, () => process.exit(exitCode));
} else if (command === 'budget' || command === 'raise-challenge' || command === 'raise') {
  try {
    const root = process.cwd();
    const schemas = loadSchemas(schemaDir);
    const data =
      command === 'budget'
        ? budgetCommand(root, schemas, args)
        : command === 'raise'
          ? raise(root, schemas, args)
          : raiseChallenge(root, schemas, args);
    if (command === 'budget') {
      const warning = estimatedWarning(data as BudgetReport);
      if (warning) console.error(warning);
    }
    const syncExit =
      command === 'raise' ? await syncAfterTransition(root, schemas, args[0] ?? '', token) : 0;
    process.stdout.write(`${JSON.stringify(data)}\n`, () => process.exit(syncExit));
  } catch (error) {
    console.error((error as Error).message);
    process.exit(error instanceof LedgerError ? error.exitCode : 1);
  }
} else if (command === 'publish' || command === 'merge') {
  try {
    const root = process.cwd();
    const schemas = loadSchemas(schemaDir);
    const { data, exitCode } = await deliveryCommand(
      root,
      schemas,
      command,
      args,
      undefined,
      token,
    );
    const syncExit = args[0] ? await syncAfterTransition(root, schemas, args[0], token) : 0;
    process.stdout.write(`${JSON.stringify(data)}\n`, () => process.exit(exitCode || syncExit));
  } catch (error) {
    console.error((error as Error).message);
    process.exit(error instanceof LedgerError ? error.exitCode : 1);
  }
} else if (
  command === 'new' ||
  command === 'status' ||
  command === 'challenge' ||
  command === 'approve' ||
  command === 'next' ||
  command === 'submit'
) {
  try {
    const root = process.cwd();
    const schemas = loadSchemas(schemaDir);
    const { data, exitCode } = workflow(root, schemas, command, args);
    const syncExit =
      command !== 'status' && command !== 'challenge' && args[0]
        ? await syncAfterTransition(root, schemas, args[0], token)
        : 0;
    process.stdout.write(`${JSON.stringify(data)}\n`, () => process.exit(exitCode || syncExit));
  } catch (error) {
    console.error((error as Error).message);
    process.exit(error instanceof LedgerError ? error.exitCode : 2);
  }
} else if (command === 'ledger') ledgerCommand(args);
else if (command === 'models') modelsCommand(args);
else if (command === 'skills') skillsCommand(args);
else if (command === 'independence') independenceCommand(args);
else runContractCommand(command, args);

function runContractCommand(command: string | undefined, args: string[]) {
  if (command !== 'validate' && command !== 'check') {
    console.error(
      'usage: factory.ts validate <file>... | check [<file>...] | skills check [--dir <path>] | models ... | independence ... | ledger verify SPEC-NNN | new ... | status SPEC-NNN | challenge SPEC-NNN | approve SPEC-NNN | next SPEC-NNN [--rail <rail>] [--recover test|implementation [--escalate]] | submit ... | publish SPEC-NNN | merge SPEC-NNN | sync SPEC-NNN | budget SPEC-NNN | raise-challenge SPEC-NNN --usd N | raise SPEC-NNN | run <role> SPEC-NNN --tool <claude|codex> [--timeout-minutes N] [--pr N] | drive SPEC-NNN [--recover test|implementation [--escalate]] [--rail <role>=<rail>]... | release prepare|finalize vX.Y.Z | version | context SPEC-NNN [--fields field,field]',
    );
    process.exit(2);
  }
  let files = args;
  if (command === 'validate' && files.length === 0) {
    console.error('usage: factory.ts validate <file>...');
    process.exit(2);
  }
  if (command === 'check' && files.length === 0) {
    const dir = 'docs/specs';
    try {
      files = readdirSync(dir)
        .filter((f) => /^SPEC-.*\.md$/.test(f))
        .sort()
        .map((f) => `${dir}/${f}`);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT') {
        console.error(`${dir}: cannot read directory (${code})`);
        process.exit(2);
      }
      files = [];
    }
  }
  const schemas = loadSchemas(schemaDir);
  const specSchema = schemas.get('spec.v1');
  let problems = 0;
  for (const file of files) {
    let text: string;
    try {
      text = readFileSync(file, 'utf8');
    } catch (e) {
      console.error(`${file}: cannot read file (${(e as NodeJS.ErrnoException).code})`);
      process.exit(2);
    }
    const found =
      command === 'check' && specSchema
        ? checkSpec(file, text, specSchema)
        : validateText(schemas, file, text);
    for (const line of found) {
      console.log(line);
      problems++;
    }
  }
  process.exitCode = problems > 0 ? 1 : 0;
}
