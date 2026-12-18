// Pure release logic: the next version from Conventional Commits since the last tag.

export type Bump = 'major' | 'minor' | 'patch';
export interface CommitInfo {
  subject: string;
  body: string;
}
export interface ReleasePlan {
  version: string;
  previous: string | null;
  bump: Bump;
  specs: string[];
}

const TAG = /^v(\d+)\.(\d+)\.(\d+)$/;
const SUBJECT = /^(\w+)(?:\([^)]*\))?(!)?: /;
const BREAKING_BODY = /^BREAKING[ -]CHANGE:/m;

export function parseTag(tag: string): [number, number, number] | null {
  const m = TAG.exec(tag);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** The highest vX.Y.Z tag, or null. */
export function latestTag(tags: readonly string[]): string | null {
  let best: string | null = null;
  let bestV: [number, number, number] = [-1, -1, -1];
  for (const tag of tags) {
    const v = parseTag(tag);
    if (!v) continue;
    if (v[0] - bestV[0] || v[1] - bestV[1] || v[2] - bestV[2]) {
      const d = v[0] - bestV[0] || v[1] - bestV[1] || v[2] - bestV[2];
      if (d > 0) {
        best = tag;
        bestV = v;
      }
    }
  }
  return best;
}

export function bumpFor(commits: readonly CommitInfo[]): Bump {
  let bump: Bump = 'patch';
  for (const c of commits) {
    const m = SUBJECT.exec(c.subject);
    if (m?.[2] === '!' || BREAKING_BODY.test(c.body)) return 'major';
    if (m?.[1] === 'feat') bump = 'minor';
  }
  return bump;
}

export function specsIn(commits: readonly CommitInfo[]): string[] {
  const found = new Set<string>();
  for (const c of commits) for (const m of c.subject.matchAll(/\bSPEC-\d{3,}\b/g)) found.add(m[0]);
  return [...found].sort();
}

export function planRelease(previous: string | null, commits: readonly CommitInfo[]): ReleasePlan {
  const bump = bumpFor(commits);
  const specs = specsIn(commits);
  const v = previous ? parseTag(previous) : null;
  if (!previous || !v) return { version: 'v0.1.0', previous: null, bump, specs };
  const [major, minor, patch] = v;
  const version =
    bump === 'major'
      ? `v${major + 1}.0.0`
      : bump === 'minor'
        ? `v${major}.${minor + 1}.0`
        : `v${major}.${minor}.${patch + 1}`;
  return { version, previous, bump, specs };
}
