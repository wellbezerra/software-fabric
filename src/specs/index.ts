// Pure spec checking: front matter, schema (via src/contracts) and body.
import { basename } from 'node:path';
import type { ValidateFunction } from 'ajv/dist/2020.js';
import { checkBody } from './body.ts';
import type { LineProblem } from './frontmatter.ts';
import { parseFrontMatter } from './frontmatter.ts';

export const maxBytes = 8192;
export { parseFrontMatter } from './frontmatter.ts';

const fmt = (file: string, p: LineProblem) =>
  p.line === null ? `${file} ${p.message}` : `${file}:${p.line} ${p.message}`;

/** Checks one spec file's text; returns lines `<file>[:<line>] <message>`. */
export function checkSpec(file: string, text: string, validate: ValidateFunction): string[] {
  const problems: LineProblem[] = [];
  const bytes = Buffer.byteLength(text, 'utf8');
  if (bytes > maxBytes) {
    problems.push({ line: null, message: `size ${bytes} bytes exceeds ${maxBytes}` });
  }
  const lines = text.split('\n').map((l) => l.replace(/\r$/, ''));
  lines.forEach((l, i) => {
    if (l.replace(/`[^`]*`/g, '').includes('{{')) {
      problems.push({ line: i + 1, message: 'placeholder {{ left in the file' });
    }
  });
  const fm = parseFrontMatter(lines);
  if (!fm.ok) return [...problems, ...fm.problems].map((p) => fmt(file, p));
  const { data, lines: keyLines, end } = fm.value;

  if (!validate(data)) {
    for (const e of validate.errors ?? []) {
      const p = e.params as Record<string, unknown>;
      const extra = p.missingProperty ?? p.additionalProperty;
      const top = e.instancePath.split('/')[1] ?? (typeof extra === 'string' ? extra : '');
      const detail = typeof extra === 'string' ? `: ${extra}` : '';
      problems.push({
        line: keyLines[top] ?? null,
        message: `front matter ${top || '/'}: ${e.message ?? 'is invalid'}${detail}`,
      });
    }
  }

  const id = typeof data.id === 'string' ? data.id : '';
  const title = typeof data.title === 'string' ? data.title : '';
  const m = /^(SPEC-\d{3})-[a-z0-9-]+\.md$/.exec(basename(file));
  if (!m) {
    problems.push({ line: null, message: 'file name must be SPEC-NNN-<slug>.md' });
  } else if (m[1] !== id) {
    problems.push({
      line: keyLines.id ?? null,
      message: `id ${id} does not match file name ${m[1]}`,
    });
  }

  const body = checkBody(lines, end, id, title);
  problems.push(...body.problems);
  const proofs = data.deferred_proofs;
  if (Array.isArray(proofs)) {
    for (const entry of proofs) {
      const ac = /^AC(\d+)\b/.exec(String(entry));
      if (ac && !body.criteria.some((c) => c.n === Number(ac[1]))) {
        problems.push({
          line: keyLines.deferred_proofs ?? null,
          message: `deferred_proofs names AC${ac[1]}, which does not exist`,
        });
      }
    }
  }
  return problems.map((p) => fmt(file, p));
}
