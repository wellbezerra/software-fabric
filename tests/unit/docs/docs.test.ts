import { describe, expect, it } from 'vitest';
import {
  checkAdapter,
  checkAdr,
  checkAdrNumbers,
  checkAgents,
  formatProblem,
} from '../../../src/docs/index.ts';

const always = () => true;
const names = [
  'Project',
  'Rules',
  'Definition of Done',
  'Roles',
  'Delegation and subagents',
  'Safety',
  'Memory and resume',
  'Tracking',
  'Commits and pull requests',
];

function agents(rows: string[], list = names): string {
  return list
    .map((n) =>
      n === 'Rules'
        ? `## Rules\n\n| ID | Rule | Enforcement |\n| --- | --- | --- |\n${rows.join('\n')}\n`
        : `## ${n}\n\ntext\n`,
    )
    .join('\n');
}

describe('formatProblem', () => {
  it('prints file:line: message', () => {
    expect(formatProblem({ file: 'a.md', line: 3, message: 'bad' })).toBe('a.md:3: bad');
  });
});

describe('checkAdapter', () => {
  it('accepts imports, headings, comments and blanks', () => {
    expect(checkAdapter('CLAUDE.md', '# H\n\n<!-- c -->\n@AGENTS.md\n<!--\nx\n-->\n')).toEqual([]);
  });

  it('flags prose with its line, even after a comment', () => {
    const found = checkAdapter('CLAUDE.md', '@AGENTS.md\n<!-- c --> rule\nplain\n');
    expect(found.map((p) => p.line)).toEqual([2, 3]);
  });

  it('flags text opening a comment on the same line', () => {
    expect(checkAdapter('CLAUDE.md', 'rule <!-- open\nhidden\n-->\n')).toHaveLength(1);
  });
});

describe('checkAgents', () => {
  it('accepts a valid file', () => {
    expect(checkAgents('A', agents(['| R-01 | x | planned: SPEC-003 |']), always)).toEqual([]);
  });

  it('accepts judgment roles and rejects unknown ones', () => {
    const rows = ['| R-01 | x | judgment: owner |', '| R-02 | y | judgment: wizard |'];
    const found = checkAgents('A', agents(rows), always);
    expect(found).toHaveLength(1);
    expect(found[0]?.message).toContain('R-02');
  });

  it('uses the injected existence test', () => {
    const rows = ['| R-01 | x | check: `a/b.ts` |'];
    expect(checkAgents('A', agents(rows), (p) => p === 'a/b.ts')).toEqual([]);
    expect(checkAgents('A', agents(rows), () => false)).toHaveLength(1);
  });

  it('rejects absolute and parent paths', () => {
    const rows = ['| R-01 | x | check: `../x` |', '| R-02 | x | check: `/etc/passwd` |'];
    expect(checkAgents('A', agents(rows), always)).toHaveLength(2);
  });

  it('flags duplicate and out-of-order IDs', () => {
    const rows = ['R-01', 'R-03', 'R-02', 'R-03'].map((i) => `| ${i} | x | planned: SPEC-001 |`);
    const messages = checkAgents('A', agents(rows), always).map((p) => p.message);
    expect(messages).toHaveLength(2);
    expect(messages[0]).toContain('R-02');
    expect(messages[1]).toContain('duplicate');
  });

  it('flags a malformed ID and a wrong column count', () => {
    const rows = ['| X-1 | x | planned: SPEC-001 |', '| R-02 | x |'];
    expect(checkAgents('A', agents(rows), always)).toHaveLength(2);
  });

  it('flags missing sections, misordering and duplicates', () => {
    const list = names.filter((n) => n !== 'Tracking');
    list.splice(3, 0, 'Safety');
    const messages = checkAgents('A', agents(['| R-01 | x | planned: SPEC-001 |'], list), always)
      .map((p) => p.message)
      .join('\n');
    expect(messages).toContain('missing section "Tracking"');
    expect(messages).toContain('out of order');
    expect(messages).toContain('duplicate section "Safety"');
  });

  it('flags a missing table', () => {
    const text = names.map((n) => `## ${n}\n\ntext\n`).join('\n');
    expect(checkAgents('A', text, always)[0]?.message).toContain('no table');
  });

  it('ignores headings inside code fences', () => {
    const text = `${agents(['| R-01 | x | planned: SPEC-001 |'])}\n\`\`\`\n## Extra\n\`\`\`\n`;
    expect(checkAgents('A', text, always)).toEqual([]);
  });
});

const goodAdr =
  '---\nstatus: accepted\ndate: 2026-12-18\nsupersedes: []\n---\n## Context\n## Decision\n## Consequences\n';

describe('checkAdr', () => {
  it('accepts a valid ADR', () => {
    expect(checkAdr('docs/adr/0001-a.md', goodAdr)).toEqual([]);
  });

  it('accepts a block-list supersedes', () => {
    expect(
      checkAdr('docs/adr/0001-a.md', goodAdr.replace('supersedes: []', 'supersedes:\n  - x')),
    ).toEqual([]);
  });

  it('flags status, date and supersedes', () => {
    const text = goodAdr
      .replace('accepted', 'done')
      .replace('2026-12-18', '2026-13-40')
      .replace('supersedes: []', 'supersedes: 0001');
    expect(checkAdr('docs/adr/0001-a.md', text)).toHaveLength(3);
  });

  it('flags missing front matter and sections', () => {
    const found = checkAdr('docs/adr/0001-a.md', '# T\n');
    expect(found.map((p) => p.message)).toHaveLength(4);
  });

  it('flags a bad file name', () => {
    expect(checkAdr('docs/adr/one.md', goodAdr)).toHaveLength(1);
  });
});

describe('checkAdrNumbers', () => {
  it('accepts continuous numbers', () => {
    expect(checkAdrNumbers(['0001-a.md', '0002-b.md'])).toEqual([]);
  });

  it('reports gaps and duplicates', () => {
    const found = checkAdrNumbers(['0001-a.md', '0003-c.md', '0003-d.md']).map((p) => p.message);
    expect(found).toHaveLength(2);
    expect(found.join('\n')).toContain('0002');
    expect(found.join('\n')).toContain('0003');
  });

  it('reports a missing 0001 when there are no ADRs', () => {
    expect(checkAdrNumbers([])[0]?.message).toContain('0001');
  });
});
