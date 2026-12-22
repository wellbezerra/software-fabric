import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CONFLICT_FILE,
  cleanup,
  drive,
  goodUpdate,
  recordedUpdate,
  type Session,
  SPEC,
  SUBJECT,
  sessions,
  settingsFiles,
  type UpdateCtx,
} from './support.ts';

/** Every `permissions.allow` entry of a Claude settings object. */
function allowEntries(settings: unknown): string[] {
  const permissions = (settings as { permissions?: { allow?: unknown } }).permissions;
  const allow = permissions?.allow;
  return Array.isArray(allow) ? allow.map(String) : [];
}

describe('SPEC-062 AC3: nothing asks or allows the session to merge', () => {
  afterAll(cleanup);

  let ctx: UpdateCtx;
  let calls: Session[];
  let settings: unknown[] = [];

  beforeAll(async () => {
    ctx = await recordedUpdate();
    const launched = sessions(ctx.fx, {
      update: async (wt, packet) => {
        settings = await settingsFiles(wt, packet);
        return goodUpdate(wt, packet);
      },
    });
    calls = launched.calls;
    await drive(ctx.fx, [SPEC], {
      launcher: launched.launcher,
      transport: ctx.tracker.transport,
      maxSteps: 1,
    });
  }, 180_000);

  it('AC3: the prompt has D, the listed files, git add, gate:fast and the commit subject', () => {
    expect(calls.map((call) => call.role)).toEqual(['implementer']);
    const text = calls[0]?.text ?? '';
    expect(text).toContain(ctx.develop);
    expect(text).toContain(CONFLICT_FILE);
    expect(text).toContain('git add');
    expect(text).toContain('gate:fast');
    expect(text).toContain(SUBJECT);
  });

  it('AC3: the prompt has no git merge --no-ff', () => {
    expect(calls[0]?.text ?? '').not.toContain('git merge --no-ff');
  });

  it('AC3: no permissions.allow entry of the settings file has git merge', () => {
    expect(settings.length).toBeGreaterThan(0);
    for (const file of settings) {
      expect(allowEntries(file).filter((entry) => entry.includes('git merge'))).toEqual([]);
    }
  });
});
