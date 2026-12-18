import type { Problem } from './problem.ts';

export const adrDir = 'docs/adr';
const nameForm = /^(\d{4})-[a-z0-9]+(-[a-z0-9]+)*\.md$/;
const statuses = ['proposed', 'accepted', 'superseded'];
const requiredSections = ['Context', 'Decision', 'Consequences'];

function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

function parseFrontMatter(lines: string[]): { end: number; fields: Map<string, string[]> } | null {
  if (lines[0]?.trim() !== '---') return null;
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---');
  if (end === -1) return null;
  const fields = new Map<string, string[]>();
  let key = '';
  for (const line of lines.slice(1, end)) {
    const pair = /^([A-Za-z_]+):\s*(.*)$/.exec(line);
    const item = /^\s*-\s+(.+)$/.exec(line);
    if (pair?.[1] !== undefined) {
      key = pair[1];
      fields.set(key, [pair[2] ?? '']);
    } else if (item?.[1] !== undefined && key !== '') {
      fields.get(key)?.push(item[1]);
    }
  }
  return { end, fields };
}

function checkFrontMatter(file: string, lines: string[]): Problem[] {
  const parsed = parseFrontMatter(lines);
  if (parsed === null) {
    return [{ file, line: 1, message: 'front matter is missing (status, date, supersedes)' }];
  }
  const problems: Problem[] = [];
  const at = (key: string) => lines.findIndex((line) => line.startsWith(`${key}:`)) + 1;
  const status = parsed.fields.get('status')?.[0];
  if (status === undefined) {
    problems.push({ file, line: 1, message: 'front matter lacks status' });
  } else if (!statuses.includes(status)) {
    problems.push({
      file,
      line: at('status'),
      message: `invalid status "${status}"; use ${statuses.join(', ')}`,
    });
  }
  const date = parsed.fields.get('date')?.[0];
  if (date === undefined) {
    problems.push({ file, line: 1, message: 'front matter lacks date' });
  } else if (!validDate(date)) {
    problems.push({ file, line: at('date'), message: `invalid date "${date}"; use YYYY-MM-DD` });
  }
  const supersedes = parsed.fields.get('supersedes');
  const first = supersedes?.[0]?.trim();
  if (supersedes === undefined) {
    problems.push({ file, line: 1, message: 'front matter lacks supersedes' });
  } else if (first !== undefined && first !== '' && !/^\[.*\]$/.test(first)) {
    problems.push({
      file,
      line: at('supersedes'),
      message: 'supersedes must be a list, for example []',
    });
  }
  return problems;
}

/** Checks one ADR file: its name, front matter and required sections. */
export function checkAdr(file: string, text: string): Problem[] {
  const base = file.slice(file.lastIndexOf('/') + 1);
  const problems: Problem[] = [];
  if (!nameForm.test(base)) {
    problems.push({ file, line: 1, message: 'ADR file name must be NNNN-<slug>.md' });
  }
  const lines = text.split(/\r?\n/);
  problems.push(...checkFrontMatter(file, lines));
  const found = new Set<string>();
  let fenced = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    const match = fenced ? null : /^##\s+(.+?)\s*$/.exec(line);
    if (match?.[1] !== undefined) found.add(match[1]);
  }
  for (const name of requiredSections) {
    if (!found.has(name)) problems.push({ file, line: 1, message: `missing section "${name}"` });
  }
  return problems;
}

/** Checks that ADR numbers are unique and continuous from 0001. Input: file names in docs/adr. */
export function checkAdrNumbers(names: string[]): Problem[] {
  const problems: Problem[] = [];
  const counts = new Map<number, number>();
  for (const name of names) {
    const match = nameForm.exec(name);
    if (match?.[1] !== undefined) {
      const number = Number(match[1]);
      counts.set(number, (counts.get(number) ?? 0) + 1);
    }
  }
  for (const [number, count] of counts) {
    if (count > 1) {
      problems.push({
        file: adrDir,
        line: 1,
        message: `ADR ${String(number).padStart(4, '0')} is used by ${count} files`,
      });
    }
  }
  const max = Math.max(0, ...counts.keys());
  for (let number = 1; number <= Math.max(max, 1); number++) {
    if (!counts.has(number)) {
      problems.push({
        file: adrDir,
        line: 1,
        message: `ADR ${String(number).padStart(4, '0')} is missing; numbers must be continuous`,
      });
    }
  }
  return problems;
}
