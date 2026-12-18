// Pure body checks for a spec file, after its front matter.
import type { LineProblem } from './frontmatter.ts';

export const sections = [
  'Objective',
  'Context',
  'Domain rules',
  'Acceptance criteria',
  'Contracts and interfaces',
  'Expected files',
  'Non-goals',
  'Docs impact',
];

export const maxCriteria = 8;

export interface Criterion {
  n: number;
  line: number;
}

const rank = { Given: 0, When: 1, Then: 2, And: 3, layer: 4, proof: 5 } as const;
type Kind = keyof typeof rank;

function checkCriterion(
  n: number,
  start: number,
  body: { line: number; text: string }[],
  out: LineProblem[],
) {
  const at = `AC${n}`;
  const seen = new Set<Kind>();
  let last = -1;
  for (const { line, text } of body) {
    const m = /^- (Given|When|Then|And|layer|proof)(?:[:,]| |$)\s*(.*)$/.exec(text);
    if (!m) {
      out.push({ line, message: `${at}: unknown bullet "${text}"` });
      continue;
    }
    const kind = m[1] as Kind;
    const value = (m[2] as string).trim();
    if (value === '') out.push({ line, message: `${at}: - ${kind} has no text` });
    if (kind === 'layer' && !['unit', 'integration', 'e2e'].includes(value)) {
      out.push({ line, message: `${at}: layer must be unit, integration or e2e` });
    }
    const r = rank[kind];
    if (r < last || (r === last && kind !== 'And')) {
      out.push({ line, message: `${at}: - ${kind} is out of order or repeated` });
    }
    last = Math.max(last, r);
    seen.add(kind);
  }
  for (const kind of ['Given', 'When', 'Then', 'layer', 'proof'] as const) {
    if (!seen.has(kind)) out.push({ line: start, message: `${at}: missing - ${kind}` });
  }
}

/** Checks everything after the front matter; `from` is the 0-based index of the first body line. */
export function checkBody(
  lines: string[],
  from: number,
  id: string,
  title: string,
): { problems: LineProblem[]; criteria: Criterion[] } {
  const problems: LineProblem[] = [];
  const criteria: Criterion[] = [];
  let fence = false;
  const headings: { level: number; text: string; idx: number }[] = [];
  for (let i = from; i < lines.length; i++) {
    const l = lines[i] as string;
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    if (fence) continue;
    const m = /^(#{1,3}) (.*)$/.exec(l);
    if (m) headings.push({ level: (m[1] as string).length, text: (m[2] as string).trim(), idx: i });
  }

  const first = headings[0];
  const expected = `${id}: ${title}`;
  if (first?.level !== 1) {
    problems.push({ line: null, message: `first heading must be "# ${expected}"` });
  } else if (first.text !== expected) {
    problems.push({
      line: first.idx + 1,
      message: `title: heading "${first.text}" must be "${expected}"`,
    });
  }

  const h2 = headings.filter((h) => h.level === 2);
  const names = h2.map((h) => h.text);
  const seenNames = new Set<string>();
  for (const h of h2) {
    if (seenNames.has(h.text))
      problems.push({ line: h.idx + 1, message: `section ${h.text} repeated` });
    seenNames.add(h.text);
    if (!sections.includes(h.text)) {
      problems.push({ line: h.idx + 1, message: `unknown section ${h.text}` });
    }
  }
  for (const s of sections) {
    if (!names.includes(s)) problems.push({ line: null, message: `section ${s} is missing` });
  }
  const known = names.filter((s, i) => sections.includes(s) && names.indexOf(s) === i);
  const order = sections.filter((s) => known.includes(s));
  known.forEach((s, i) => {
    if (s !== order[i]) {
      const h = h2.find((x) => x.text === s) as { idx: number };
      problems.push({ line: h.idx + 1, message: `section ${s} is out of order` });
    }
  });

  for (const h of h2) {
    if (
      !sections.includes(h.text) ||
      h.idx !== (h2.find((x) => x.text === h.text) as { idx: number }).idx
    )
      continue;
    const next = headings.find((x) => x.idx > h.idx && x.level <= 2);
    const stop = next ? next.idx : lines.length;
    const content = lines.slice(h.idx + 1, stop);
    if (content.every((l) => l.trim() === '')) {
      problems.push({ line: h.idx + 1, message: `section ${h.text} is empty` });
      continue;
    }
    if (h.text === 'Objective') {
      const text = content.join('\n').trim();
      if (/\n[ \t]*\n/.test(text)) {
        problems.push({ line: h.idx + 1, message: 'section Objective must be one paragraph' });
      }
    }
    if (h.text === 'Acceptance criteria') {
      const subs = headings.filter((x) => x.idx > h.idx && x.idx < stop && x.level === 3);
      if (subs.length === 0) {
        problems.push({ line: h.idx + 1, message: 'Acceptance criteria has no criterion' });
      }
      if (subs.length > maxCriteria) {
        problems.push({
          line: h.idx + 1,
          message: `Acceptance criteria has ${subs.length} criteria, at most ${maxCriteria}`,
        });
      }
      subs.forEach((s, i) => {
        const m = /^AC(\d+): \S.*$/.exec(s.text);
        const n = i + 1;
        if (!m) {
          problems.push({
            line: s.idx + 1,
            message: `criterion heading "${s.text}" must be "AC${n}: <title>"`,
          });
        } else if (Number(m[1]) !== n) {
          problems.push({
            line: s.idx + 1,
            message: `AC${m[1]} must be AC${n} (numbered from 1 without gaps)`,
          });
        }
        criteria.push({ n: m ? Number(m[1]) : n, line: s.idx + 1 });
        const end = subs[i + 1] ? (subs[i + 1] as { idx: number }).idx : stop;
        const bullets: { line: number; text: string }[] = [];
        for (let k = s.idx + 1; k < end; k++) {
          const l = lines[k] as string;
          if (/^- /.test(l)) bullets.push({ line: k + 1, text: l.trimEnd() });
        }
        checkCriterion(m ? Number(m[1]) : n, s.idx + 1, bullets, problems);
      });
    }
  }

  return { problems, criteria };
}
