// Pure models logic: read models.yaml, validate it, and check the independence rules.
import { parse } from 'yaml';
import { formatProblem, type SchemaSet, validateDocument } from '../contracts/index.ts';

export const ROLES = ['planner', 'implementer', 'validator', 'reviewer', 'pr-reviewer'] as const;
export type Role = (typeof ROLES)[number];

export interface RoleEntry {
  model: string;
  effort?: string;
  fallbacks?: string[];
}
export interface ModelsFile {
  schema: string;
  default_rail: string;
  rails: Record<string, Record<Role, RoleEntry>>;
  tasks: Record<string, string>;
}

const INDEPENDENT: readonly Role[] = ['validator', 'reviewer', 'pr-reviewer'];

function models(entry: RoleEntry): string[] {
  return [entry.model, ...(entry.fallbacks ?? [])];
}

/** Problems when a validator or reviewer model (primary or fallback) is one of the implementer's. */
export function checkConfigIndependence(doc: ModelsFile): string[] {
  const out: string[] = [];
  for (const [rail, roles] of Object.entries(doc.rails)) {
    const used = new Set(models(roles.implementer));
    for (const role of INDEPENDENT) {
      for (const m of models(roles[role])) {
        if (used.has(m)) {
          out.push(`rail ${rail} role ${role}: model ${m} is also an implementer model`);
        }
      }
    }
  }
  return out;
}

/** Parses and validates the text of a models file; returns the document or problem lines. */
export function checkModelsText(
  schemas: SchemaSet,
  file: string,
  text: string,
): { doc: ModelsFile | null; problems: string[] } {
  let raw: unknown;
  try {
    raw = parse(text);
  } catch (e) {
    const message = (e as Error).message.split('\n')[0] ?? 'invalid YAML';
    return {
      doc: null,
      problems: [
        formatProblem(file, null, { pointer: '/', message: `malformed YAML: ${message}` }),
      ],
    };
  }
  const found = validateDocument(schemas, raw).map((p) => formatProblem(file, null, p));
  if (found.length > 0) return { doc: null, problems: found };
  const doc = raw as ModelsFile;
  const problems: string[] = [];
  if (!Object.hasOwn(doc.rails, doc.default_rail)) {
    problems.push(
      formatProblem(file, null, {
        pointer: '/default_rail',
        message: `must be a key of rails: ${doc.default_rail}`,
      }),
    );
  }
  for (const line of checkConfigIndependence(doc)) problems.push(`${file} ${line}`);
  return { doc, problems };
}

export interface ModelResult {
  spec: string;
  role: string;
  model: string;
}

/** Problems when another role's result used the same model as the implementer's, or another spec. */
export function checkResultIndependence(
  implementer: ModelResult,
  other: ModelResult,
  otherName = other.role,
): string[] {
  const out: string[] = [];
  if (implementer.role !== 'implementer') {
    out.push(`first result must be an implementer result, got role ${implementer.role}`);
  }
  if (!INDEPENDENT.includes(other.role as Role)) {
    out.push(`${otherName}: role ${other.role} must be validator, reviewer or pr-reviewer`);
  }
  if (implementer.spec !== other.spec) {
    out.push(`${otherName}: results are for different specs (${implementer.spec}, ${other.spec})`);
  }
  if (implementer.model === other.model) {
    out.push(`${otherName}: ${other.role} used the implementer's model ${other.model}`);
  }
  return out;
}

/** Looks up a role's model; null when the rail or the role is unknown. */
export function getModel(doc: ModelsFile, role: string, rail?: string): string | null {
  const name = rail ?? doc.default_rail;
  if (!Object.hasOwn(doc.rails, name) || !(ROLES as readonly string[]).includes(role)) return null;
  const roles = doc.rails[name];
  return roles && Object.hasOwn(roles, role) ? roles[role as Role].model : null;
}
