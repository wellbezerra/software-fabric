import type { Dirent } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from 'vitest';
// Reused harness (SPEC-029, which builds on SPEC-018): isolated repositories, fake launchers and transport.
import {
  type Fixture,
  MODELS_YAML,
  nextPacket,
  type Packet,
  worktreeOf,
} from '../SPEC-029/support.ts';

export * from '../SPEC-029/support.ts';

/** A packet.v1 issued with the optional `escalated` flag (SPEC-033 contracts). */
export type EscalatedPacket = Packet & { escalated?: boolean };

const CLAUDE_LARGE_LINE = '      large: claude-opus-5-5';

/** The fixture's models.yaml with the claude rail's tiers.large set to `model`. */
export function modelsWithClaudeLarge(model: string): string {
  const models = MODELS_YAML.replace(CLAUDE_LARGE_LINE, `      large: ${model}`);
  expect(models).not.toBe(MODELS_YAML);
  return models;
}

/** Every file under the packet directories of the main checkout and the spec worktree. */
export async function packetFiles(fx: Fixture): Promise<string[]> {
  const found: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [] as Dirent[]);
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path);
      else found.push(path);
    }
  };
  await walk(join(fx.dir, '.factory/packets'));
  await walk(join(worktreeOf(fx), '.factory/packets'));
  return found.sort();
}

/** Runs `next` with the given arguments and parses the packet on success. */
export async function issueNext(fx: Fixture, args: string[]) {
  const issued = await nextPacket(fx, args);
  return { ...issued, packet: issued.packet as EscalatedPacket | undefined };
}
