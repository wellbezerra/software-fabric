import { linkSync, lstatSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SchemaSet } from '../contracts/index.ts';
import { LedgerError, transition } from '../ledger/index.ts';
import { checkSpecText, exists, read, rejectSymlinks, specDir, specFiles } from './repository.ts';

export interface Draft {
  slug: string;
  title: string;
  milestone: string;
  issue: number;
}

export function createDraft(root: string, schemas: SchemaSet, id: string, draft: Draft): void {
  const { slug, issue, title, milestone } = draft;
  if (
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) ||
    !title.trim() ||
    title !== title.trim() ||
    /[\p{Cc}\p{Zl}\p{Zp}]/u.test(title) ||
    !/^M\d+$/.test(milestone) ||
    !Number.isSafeInteger(issue) ||
    issue < 1
  )
    throw new LedgerError('invalid draft inputs');

  const relative = `${specDir}/${id}-${slug}.md`;
  const path = join(root, relative);
  const template = read(join(root, specDir, 'TEMPLATE.md'));
  const text = template
    .replace(/^### AC1: {{title}}$/m, '### AC1: TODO')
    .replace(/^(title: )?{{([^{}\n]+)}}|{{([^{}\n]+)}}/gm, (_token, key, first, inline) => {
      const field = first ?? inline;
      switch (field) {
        case 'title':
          return key ? `title: ${JSON.stringify(title)}` : title;
        case 'SPEC-NNN':
          return id;
        case 'M1':
          return milestone;
        case 'issue number':
          return String(issue);
        case 'unit|integration|e2e':
          return 'integration';
        default:
          return `TODO: ${field}`;
      }
    });
  checkSpecText(schemas, relative, text);

  const lock = join(root, specDir, `.${id}.lock`);
  const ledger = join(root, 'docs/ledger', `${id}.jsonl`);
  rejectSymlinks(ledger);
  try {
    mkdirSync(lock);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST')
      throw new LedgerError(`${id}: draft creation is locked`);
    throw error;
  }
  try {
    if (specFiles(root, id).length > 0 || exists(ledger))
      throw new LedgerError(`${id}: spec or ledger already exists`);
    const temporary = join(lock, 'draft.md');
    writeFileSync(temporary, text, { flag: 'wx', flush: true });
    try {
      linkSync(temporary, path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST')
        throw new LedgerError(`${id}: spec already exists`);
      throw error;
    }
    try {
      transition(root, { spec: id, issue, prev: null, to: 'draft' });
    } catch (error) {
      if (exists(path)) {
        const current = lstatSync(path);
        const published = lstatSync(temporary);
        if (current.dev === published.dev && current.ino === published.ino) rmSync(path);
      }
      throw error;
    }
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}
