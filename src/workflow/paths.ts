import { matchesGlob } from 'node:path';
import { LedgerError } from '../ledger/index.ts';

export const acceptance = 'tests/acceptance';

export function protectedPath(path: string): boolean {
  return (
    /(?:^|\/)(?:\.env[^/]*|\.factory|\.git)(?:\/|$)/i.test(path) ||
    /^(?:docs\/)?(?:ledger|checkpoints?|tokens?|secrets?)(?:\/|$)/i.test(path) ||
    /\.(?:pem|key|pfx|p12)$/i.test(path)
  );
}

function section(text: string, heading: string): string {
  const lines: string[] = [];
  let active = false;
  let fence: string | undefined;
  for (const line of text.split(/\r?\n/)) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker.startsWith(fence)) fence = undefined;
      if (active && heading === 'Expected files') throw new LedgerError(`code fence in ${heading}`);
      continue;
    }
    if (fence) continue;
    if (/^## /.test(line)) {
      if (active) break;
      active = line.trimEnd() === `## ${heading}`;
    } else if (active) lines.push(line);
  }
  return lines.join('\n');
}

export function expectedPaths(text: string): string[] {
  const body = section(text, 'Expected files');
  const entries = Array.from(body.matchAll(/`([^`]+)`/g), (part) => part[1] as string);
  if (body.replace(/`[^`]+`/g, '').includes('`') || entries.length === 0)
    throw new LedgerError('Expected files must contain backtick-delimited paths');

  return [
    ...new Set(
      entries.filter((entry) => {
        if (!/^[A-Za-z0-9_.?*{},/-]+$/.test(entry))
          throw new LedgerError(`unsafe Expected files path: ${entry}`);
        const pieces = entry.split('/');
        const expanded = pieces.map((piece) => {
          if (/^[A-Za-z0-9_.?*-]+$/.test(piece)) return [piece];
          const brace =
            /^([A-Za-z0-9_.?*-]*)\{([A-Za-z0-9_.-]+(?:,[A-Za-z0-9_.-]+)+)\}([A-Za-z0-9_.?*-]*)$/.exec(
              piece,
            );
          if (brace?.[2]) return brace[2].split(',').map((part) => `${brace[1]}${part}${brace[3]}`);
          throw new LedgerError(`ambiguous Expected files pattern: ${entry}`);
        });
        if (
          expanded.some((parts) =>
            parts.some(
              (part) => part === '.' || part === '..' || /^(?:\.env|\.factory$|\.git$)/i.test(part),
            ),
          )
        )
          throw new LedgerError(`unsafe Expected files path: ${entry}`);
        if (protectedPath(entry)) throw new LedgerError(`unsafe Expected files path: ${entry}`);
        if (entry === acceptance || entry.startsWith(`${acceptance}/`)) return false;
        const first = expanded[0] ?? [];
        const second = expanded[1] ?? [];
        if (
          first.some((part) => /[?*]/.test(part) || protectedPath(part)) ||
          expanded.some((parts) => parts.some((part) => /^\./.test(part) && /[?*]/.test(part))) ||
          (first.includes('docs') &&
            second.some((part) =>
              ['ledger', 'checkpoint', 'checkpoints', 'token', 'tokens', 'secret', 'secrets'].some(
                (name) => matchesGlob(name, part),
              ),
            )) ||
          (first.includes('tests') && second.some((part) => matchesGlob('acceptance', part)))
        )
          throw new LedgerError(`overbroad Expected files pattern: ${entry}`);
        return true;
      }),
    ),
  ];
}

export function publicContracts(text: string): string[] {
  return [
    ...new Set(
      Array.from(
        section(text, 'Contracts and interfaces').matchAll(/`([^`]+)`/g),
        (part) => part[1] as string,
      ).filter(
        (path) =>
          !protectedPath(path) &&
          (/^schemas\/[A-Za-z0-9_-]+\.v\d+\.json$/.test(path) ||
            /^docs\/contracts\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.(?:md|json|yaml)$/.test(path)),
      ),
    ),
  ];
}
