import type { Problem } from './problem.ts';

const importLine = /^@\S+$/;
const headingLine = /^#{1,6}(\s.*)?$/;

/** A tool adapter may hold only imports, headings, HTML comments and blank lines. */
export function checkAdapter(file: string, text: string): Problem[] {
  const problems: Problem[] = [];
  let inComment = false;
  text.split(/\r?\n/).forEach((raw, index) => {
    let rest = raw;
    if (inComment) {
      const end = rest.indexOf('-->');
      if (end === -1) return;
      inComment = false;
      rest = rest.slice(end + 3);
    }
    for (let start = rest.indexOf('<!--'); start !== -1; start = rest.indexOf('<!--')) {
      const end = rest.indexOf('-->', start + 4);
      if (end === -1) {
        inComment = true;
        rest = rest.slice(0, start);
        break;
      }
      rest = rest.slice(0, start) + rest.slice(end + 3);
    }
    const line = rest.trim();
    if (line === '' || importLine.test(line) || headingLine.test(line)) return;
    problems.push({
      file,
      line: index + 1,
      message: 'tool adapters hold no rules; only imports, headings and comments are allowed',
    });
  });
  return problems;
}
