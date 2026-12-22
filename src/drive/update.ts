import { matchesGlob } from 'node:path';
import { type DeliveryTransport, GitHubDelivery } from '../github/index.ts';
import { head } from '../ledger/git.ts';
import { LedgerError, type UpdateEvidence } from '../ledger/index.ts';
import { deliveryConfig } from '../workflow/delivery.ts';
import { expectedPaths } from '../workflow/paths.ts';
import { autoMerge, hasCommit } from '../workflow/update.ts';

/**
 * Reads develop's head D with the transport and test-merges it into the HEAD of the spec checkout
 * in a temporary location. Returns null when there is no remote develop or the merge is clean, and
 * the update to record when it conflicts. Throws a {@link LedgerError} for a stop: D missing from
 * the local repository, or a conflict outside the Expected files. The checkout never changes and
 * nothing is fetched.
 */
export async function developConflict(
  root: string,
  id: string,
  specText: string,
  transport: DeliveryTransport | undefined,
  token: string | undefined,
): Promise<UpdateEvidence | null> {
  const adapter = transport ?? new GitHubDelivery(root, deliveryConfig(root), token);
  const develop = await adapter.branchHead('develop');
  if (!develop) return null;
  if (!hasCommit(root, develop))
    throw new LedgerError(`develop head ${develop} is not in the local repository; fetch develop`);
  const { conflicts } = autoMerge(root, head(root), develop);
  if (conflicts.length === 0) return null;
  const expected = expectedPaths(specText);
  const outside = conflicts.filter((path) => !expected.some((glob) => matchesGlob(path, glob)));
  if (outside.length > 0)
    throw new LedgerError(
      `${id} conflicts with develop ${develop} outside its Expected files: ${outside.join(', ')}; the owner decides the scope`,
    );
  return { develop_sha: develop, files: conflicts };
}
