// Pure parser for the YAML subset used by spec front matter.

export type Scalar = string | number;
export type Value = Scalar | Scalar[];

export interface FrontMatter {
  data: Record<string, Value>;
  /** 1-based line of each key. */
  lines: Record<string, number>;
  /** 1-based line of the closing `---`. */
  end: number;
}

export interface LineProblem {
  line: number | null;
  message: string;
}

export type ParseResult = { ok: true; value: FrontMatter } | { ok: false; problems: LineProblem[] };

function scalar(raw: string): Scalar | null {
  const s = raw.trim();
  if (s === '') return null;
  if (s.startsWith('"')) {
    try {
      const v: unknown = JSON.parse(s);
      return typeof v === 'string' ? v : null;
    } catch {
      return null;
    }
  }
  if (/^[[\]{}]/.test(s) || s.startsWith("'") || /^[|>&*!#%@`]/.test(s)) return null;
  if (/^-?\d+(?:\.\d+)?$/.test(s)) return Number(s);
  return s;
}

function splitInline(body: string): string[] | null {
  const parts: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < body.length; i++) {
    const c = body[i] as string;
    if (c === '"' && body[i - 1] !== '\\') quoted = !quoted;
    if (c === ',' && !quoted) {
      parts.push(cur);
      cur = '';
    } else cur += c;
  }
  if (quoted) return null;
  parts.push(cur);
  return parts;
}

function inlineList(raw: string): Scalar[] | null {
  const m = /^\[(.*)\]$/.exec(raw.trim());
  if (!m) return null;
  const body = (m[1] as string).trim();
  if (body === '') return [];
  const parts = splitInline(body);
  if (!parts) return null;
  const out: Scalar[] = [];
  for (const p of parts) {
    const v = scalar(p);
    if (v === null) return null;
    out.push(v);
  }
  return out;
}

/** Parses the front matter at the top of a file; `lines` are the file's lines. */
export function parseFrontMatter(lines: string[]): ParseResult {
  if (lines[0]?.trimEnd() !== '---') {
    return { ok: false, problems: [{ line: 1, message: 'front matter must start with ---' }] };
  }
  let end = -1;
  for (let i = 1; i < lines.length; i++) {
    if ((lines[i] as string).trimEnd() === '---') {
      end = i;
      break;
    }
  }
  if (end === -1) {
    return { ok: false, problems: [{ line: 1, message: 'front matter has no closing ---' }] };
  }
  const data: Record<string, Value> = {};
  const keyLines: Record<string, number> = {};
  const problems: LineProblem[] = [];
  let openList: Scalar[] | null = null;
  for (let i = 1; i < end; i++) {
    const raw = lines[i] as string;
    const n = i + 1;
    if (raw.trim() === '') continue;
    const item = /^\s*-\s+(.*)$/.exec(raw);
    if (item && openList) {
      const v = scalar(item[1] as string);
      if (v === null) problems.push({ line: n, message: 'list item is not a string or integer' });
      else openList.push(v);
      continue;
    }
    openList = null;
    const kv = /^([A-Za-z_][A-Za-z0-9_]*):(?:[ \t]+(.*))?$/.exec(raw.trimEnd());
    if (!kv) {
      problems.push({ line: n, message: 'front matter line is outside the YAML subset' });
      continue;
    }
    const key = kv[1] as string;
    const rest = (kv[2] ?? '').trim();
    if (key in data) {
      problems.push({ line: n, message: `duplicate key ${key}` });
      continue;
    }
    keyLines[key] = n;
    if (rest === '') {
      openList = [];
      data[key] = openList;
    } else if (rest.startsWith('[')) {
      const list = inlineList(rest);
      if (list === null) {
        problems.push({ line: n, message: `${key}: malformed inline list` });
      } else data[key] = list;
    } else {
      const v = scalar(rest);
      if (v === null)
        problems.push({ line: n, message: `${key}: value is outside the YAML subset` });
      else data[key] = v;
    }
  }
  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, value: { data, lines: keyLines, end: end + 1 } };
}
