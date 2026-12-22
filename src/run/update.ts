import { json } from '../workflow/assignment.ts';
import { mergedPaths, updateDeliveryProblem } from '../workflow/update.ts';
import type { Packet } from './types.ts';

/**
 * The write violations of an update session without the paths its merge of develop brought in:
 * those equal to git's automatic merge of the parents are not violations.
 */
export function exemptMerged(worktree: string, packet: Packet, violations: string[]): string[] {
  if (!packet.update || violations.length === 0) return violations;
  const merged = mergedPaths(worktree, packet);
  return violations.filter((path) => !merged.has(path));
}

/**
 * Why the delivery of an update packet is refused (a message starting `update delivery`), or null.
 * Checked before any gate or ledger write; only for a valid result of a session that started.
 */
export function deliveryRefusal(
  worktree: string,
  packet: Packet,
  resultFile: string,
  usable: boolean,
): string | null {
  if (!packet.update || !usable) return null;
  const result = json(resultFile) as Parameters<typeof updateDeliveryProblem>[2];
  return updateDeliveryProblem(worktree, packet, result) ?? null;
}
