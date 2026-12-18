import type { Problem } from './problem.ts';

export const sections = [
  'Project',
  'Rules',
  'Definition of Done',
  'Roles',
  'Delegation and subagents',
  'Safety',
  'Memory and resume',
  'Tracking',
  'Commits and pull requests',
] as const;

const roles = ['planner', 'implementer', 'validator', 'reviewer', 'pr-reviewer', 'owner'];
const checkForm = /^check: `([^`]+)`$/;
const plannedForm = /^planned: SPEC-\d{3,}$/;
const judgmentForm = /^judgment: (\S+)$/;
const idForm = /^R-(\d{2,})$/;

interface Heading {
  name: string;
  line: number;
}

function headings(lines: string[]): Heading[] {
  const found: Heading[] = [];
  let fenced = false;
  lines.forEach((line, index) => {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    const match = fenced ? null : /^##\s+(.+?)\s*$/.exec(line);
    if (match?.[1]) found.push({ name: match[1], line: index + 1 });
  });
  return found;
}

function checkSections(file: string, found: Heading[]): Problem[] {
  const problems: Problem[] = [];
  for (const name of sections) {
    if (!found.some((heading) => heading.name === name)) {
      problems.push({ file, line: 1, message: `missing section "${name}"` });
    }
  }
  const seen = new Set<string>();
  let top = -1;
  for (const heading of found) {
    const index = (sections as readonly string[]).indexOf(heading.name);
    if (index === -1) continue;
    if (seen.has(heading.name)) {
      problems.push({ file, line: heading.line, message: `duplicate section "${heading.name}"` });
      continue;
    }
    seen.add(heading.name);
    if (index < top) {
      const after = sections[top];
      problems.push({
        file,
        line: heading.line,
        message: `section "${heading.name}" is out of order; it must come before "${after}"`,
      });
    } else {
      top = index;
    }
  }
  return problems;
}

function cells(row: string): string[] {
  return row
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function checkEnforcement(
  file: string,
  line: number,
  id: string,
  value: string,
  exists: (path: string) => boolean,
): Problem[] {
  const problem = (message: string): Problem[] => [{ file, line, message: `${id}: ${message}` }];
  if (value === '') return problem('enforcement is empty');
  const check = checkForm.exec(value);
  if (check?.[1] !== undefined) {
    const path = check[1];
    const safe = !path.startsWith('/') && !path.split('/').includes('..');
    return safe && exists(path) ? [] : problem(`check path does not exist: ${path}`);
  }
  if (plannedForm.test(value)) return [];
  const role = judgmentForm.exec(value)?.[1];
  if (role !== undefined) {
    return roles.includes(role) ? [] : problem(`unknown judgment role: ${role}`);
  }
  return problem(
    `invalid enforcement "${value}"; use check: \`path\`, planned: SPEC-NNN or judgment: role`,
  );
}

function checkRules(
  file: string,
  lines: string[],
  section: Heading,
  end: number,
  exists: (path: string) => boolean,
): Problem[] {
  const rows: { text: string; line: number }[] = [];
  for (let index = section.line; index < end; index++) {
    const text = lines[index] ?? '';
    if (text.trim().startsWith('|')) rows.push({ text, line: index + 1 });
  }
  const header = rows[0];
  if (header === undefined) {
    return [
      { file, line: section.line, message: 'Rules has no table with ID | Rule | Enforcement' },
    ];
  }
  const names = cells(header.text).map((cell) => cell.toLowerCase());
  if (names.join('|') !== 'id|rule|enforcement') {
    return [
      { file, line: header.line, message: 'Rules table columns must be ID | Rule | Enforcement' },
    ];
  }
  const problems: Problem[] = [];
  const seen = new Set<string>();
  let last = 0;
  for (const row of rows.slice(1)) {
    const parts = cells(row.text);
    if (parts.every((part) => /^:?-+:?$/.test(part))) continue;
    if (parts.length !== 3) {
      problems.push({ file, line: row.line, message: 'rule row must have exactly 3 columns' });
      continue;
    }
    const [id = '', rule = '', enforcement = ''] = parts;
    const number = idForm.exec(id)?.[1];
    if (number === undefined) {
      problems.push({ file, line: row.line, message: `invalid rule ID "${id}"; use R-NN` });
    } else if (seen.has(id)) {
      problems.push({ file, line: row.line, message: `${id}: duplicate rule ID` });
    } else {
      seen.add(id);
      if (Number(number) < last) {
        problems.push({ file, line: row.line, message: `${id}: rule ID out of order` });
      }
      last = Math.max(last, Number(number));
    }
    const label = id;
    if (rule === '')
      problems.push({ file, line: row.line, message: `${label}: rule text is empty` });
    problems.push(...checkEnforcement(file, row.line, label, enforcement, exists));
  }
  if (seen.size === 0 && problems.length === 0) {
    problems.push({ file, line: section.line, message: 'Rules table has no rules' });
  }
  return problems;
}

/** Checks AGENTS.md: required sections in order, and the rules table. `exists` is a repo path test. */
export function checkAgents(
  file: string,
  text: string,
  exists: (path: string) => boolean,
): Problem[] {
  const lines = text.split(/\r?\n/);
  const found = headings(lines);
  const problems = checkSections(file, found);
  const index = found.findIndex((heading) => heading.name === 'Rules');
  const section = found[index];
  if (section !== undefined) {
    const end = found[index + 1]?.line ?? lines.length + 1;
    problems.push(...checkRules(file, lines, section, end - 1, exists));
  }
  return problems.sort((a, b) => a.line - b.line);
}
