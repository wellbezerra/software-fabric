import { type SchemaSet, validateText } from '../contracts/index.ts';
import { exists, read } from '../workflow/repository.ts';

/** Whether the result file exists and validates against result.v1. */
export function resultState(schemas: SchemaSet, file: string) {
  if (!exists(file)) return { exists: false, valid: false };
  try {
    return { exists: true, valid: validateText(schemas, file, read(file)).length === 0 };
  } catch {
    return { exists: true, valid: false };
  }
}

/**
 * Why a present result file is not usable for the assignment, or null when it is. A schema failure
 * lists the schema errors; otherwise it names which of spec, role, model or head_sha mismatches.
 */
export function resultProblem(
  schemas: SchemaSet,
  file: string,
  expected: { spec: string; role: string; model: string; head: string },
): string | null {
  let text: string;
  try {
    text = read(file);
  } catch (error) {
    return `result file cannot be read: ${error instanceof Error ? error.message : String(error)}`;
  }
  const errors = validateText(schemas, file, text);
  if (errors.length > 0) return `result does not validate against result.v1: ${errors.join('; ')}`;
  const doc = JSON.parse(text) as Record<string, unknown>;
  const bad = (['spec', 'role', 'model', 'head_sha'] as const)
    .filter((key) => doc[key] !== (key === 'head_sha' ? expected.head : expected[key]))
    .map((key) =>
      key === 'head_sha'
        ? `head_sha ${String(doc.head_sha)} is not the current HEAD ${expected.head}`
        : `${key} ${String(doc[key])} is not the assigned ${expected[key]}`,
    );
  return bad.length > 0 ? `result does not match the assignment: ${bad.join('; ')}` : null;
}
