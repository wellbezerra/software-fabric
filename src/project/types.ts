export type FieldValue =
  | { singleSelectOptionId: string }
  | { iterationId: string }
  | { text: string }
  | { number: number };

export interface ProjectIssue {
  number: number;
  id: string;
  title: string;
  milestone: number | null;
  labels: string[];
}

export interface ProjectPull {
  number: number;
  id: string;
  head: string;
  base: string;
  headRepository: string;
  baseRepository: string;
  body: string;
  assignees: string[];
  labels: string[];
  milestone: number | null;
}

export interface ProjectSnapshot {
  id: string;
  fields: {
    id: string;
    name: string;
    type: 'select' | 'iteration' | 'text' | 'number' | 'unsupported';
    options?: { id: string; name: string }[];
  }[];
  items: { id: string; contentId: string; values: Record<string, FieldValue> }[];
}

export interface ProjectAdapter {
  verifyIdentity(): Promise<void>;
  milestones(): Promise<{ number: number; title: string }[]>;
  issue(number: number): Promise<ProjectIssue>;
  issues(): Promise<ProjectIssue[]>;
  createIssue(title: string, milestone: number): Promise<ProjectIssue>;
  linkedBranches(issueNumber: number): Promise<string[]>;
  pulls(base: 'develop' | 'main', heads?: string[]): Promise<ProjectPull[]>;
  project(): Promise<ProjectSnapshot>;
  updatePull(
    number: number,
    changes: { assignees?: string[]; labels?: string[]; milestone?: number },
  ): Promise<void>;
  addItem(projectId: string, contentId: string): Promise<string>;
  setField(projectId: string, itemId: string, fieldId: string, value: FieldValue): Promise<void>;
}
