// Pure comparison of a versioned ruleset with the live one. Only fields in the file are compared.

type Json = unknown;
export type Ruleset = Record<string, Json> & { name: string };
interface Rule {
  type: string;
  parameters?: Record<string, Json>;
}
interface StatusCheck {
  context: string;
  integration_id?: number;
}

function isObject(v: Json): v is Record<string, Json> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Differences where `want` is not contained in `have`; objects compare by the keys of `want`. */
function subsetDiff(want: Json, have: Json, path: string): string[] {
  if (isObject(want)) {
    if (!isObject(have)) return [`${path} differs`];
    return Object.keys(want).flatMap((k) => subsetDiff(want[k], have[k], `${path}.${k}`));
  }
  return JSON.stringify(want) === JSON.stringify(have) ? [] : [`${path} differs`];
}

function checkDiff(name: string, want: Rule, have: Rule): string[] {
  const out: string[] = [];
  const wantChecks = (want.parameters?.required_status_checks ?? []) as StatusCheck[];
  const haveChecks = (have.parameters?.required_status_checks ?? []) as StatusCheck[];
  for (const w of wantChecks) {
    const h = haveChecks.find((c) => c.context === w.context);
    if (!h) out.push(`${name}: required check ${w.context} is missing`);
    else if (w.integration_id !== undefined && h.integration_id !== w.integration_id) {
      out.push(`${name}: required check ${w.context} integration_id differs`);
    }
  }
  for (const h of haveChecks) {
    if (!wantChecks.some((c) => c.context === h.context)) {
      out.push(`${name}: required check ${h.context} is not in the file`);
    }
  }
  const { required_status_checks: _a, ...wantRest } = want.parameters ?? {};
  for (const d of subsetDiff(wantRest, have.parameters ?? {}, `rule required_status_checks`)) {
    out.push(
      `${name}: ${d.replace('rule required_status_checks.', 'rule required_status_checks parameter ')}`,
    );
  }
  return out;
}

export function diffRuleset(want: Ruleset, have: Ruleset | undefined): string[] {
  const name = want.name;
  if (!have) return [`${name}: ruleset is missing on GitHub`];
  const out: string[] = [];
  for (const field of ['name', 'target', 'enforcement', 'bypass_actors', 'conditions'] as const) {
    if (!(field in want)) continue;
    for (const d of subsetDiff(want[field], have[field], field)) out.push(`${name}: ${d}`);
  }
  if (Array.isArray(want.rules)) {
    const wantRules = want.rules as Rule[];
    const haveRules = (Array.isArray(have.rules) ? have.rules : []) as Rule[];
    for (const w of wantRules) {
      const h = haveRules.find((r) => r.type === w.type);
      if (!h) {
        out.push(`${name}: rule ${w.type} is missing`);
      } else if (w.type === 'required_status_checks') {
        out.push(...checkDiff(name, w, h));
      } else {
        for (const d of subsetDiff(w.parameters ?? {}, h.parameters ?? {}, `rule ${w.type}`)) {
          out.push(`${name}: ${d.replace(`rule ${w.type}.`, `rule ${w.type} parameter `)}`);
        }
      }
    }
    for (const h of haveRules) {
      if (!wantRules.some((r) => r.type === h.type))
        out.push(`${name}: rule ${h.type} is not in the file`);
    }
  }
  return out;
}

export function diffRulesets(wanted: readonly Ruleset[], live: readonly Ruleset[]): string[] {
  return wanted.flatMap((w) =>
    diffRuleset(
      w,
      live.find((l) => l.name === w.name),
    ),
  );
}
