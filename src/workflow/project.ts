import type { SchemaSet } from '../contracts/index.ts';
import { LedgerError } from '../ledger/index.ts';
import { type ProjectAdapter, projectEnabled, syncProject } from '../project/index.ts';

export async function projectCommand(
  root: string,
  schemas: SchemaSet,
  args: string[],
  adapter?: ProjectAdapter,
  token?: string,
) {
  const [spec] = args;
  if (args.length !== 1 || !spec || !/^SPEC-\d{3}$/.test(spec))
    throw new LedgerError('usage: factory sync SPEC-NNN', 2);
  return syncProject(root, schemas, spec, adapter, token);
}

export async function syncAfterTransition(
  root: string,
  schemas: SchemaSet,
  spec: string,
  token?: string,
) {
  try {
    if (projectEnabled(root)) await syncProject(root, schemas, spec, undefined, token);
    return 0;
  } catch (error) {
    console.error(
      `Project sync failed for ${spec}. Retry factory sync ${spec}. ${(error as Error).message}`,
    );
    return 1;
  }
}
