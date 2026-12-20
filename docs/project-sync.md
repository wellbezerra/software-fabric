# Synchronize Project #6

Enable synchronization in the armed checkout and keep the GitHub App
installation settings described above. The installation needs access to
Project #6 and permission to write repository issues and pull request metadata.

```yaml
project:
  enabled: true
  status:
    draft: Ready
  sprint: Sprint 1
  size: Small
  related:
    SPEC-014:
      - kind: epic
        title: M2 rollout
        milestone: M2
      - kind: task
        title: Coordinate rollout
        milestone: M2
        issue: 43
```

Run `factory sync SPEC-NNN` to reconcile verified local ledger state with the
configured repository. The spec's front-matter issue number must resolve to an
existing issue. Each related task, decision or epic uses its explicit issue
number or its exact title and GitHub milestone. For a milestone code such as
`M2`, the factory also accepts a GitHub title prefixed by that code. An ambiguous
match refuses synchronization. A declared title and milestone with no match
creates one issue and places it on Project #6.

The workspace is `software-factory`. The default Status maps draft to Ready,
approved and implementing to In progress, validating, reviewing and
awaiting_merge to In review, blocked to Blocked, and merged to Done. Override
individual states with `project.status`. When configured, Sprint and Size must
match the project's fields and options. Pull requests inherit their issue's
labels and milestone and include the owner as an assignee. An implementation
PR needs `Closes #N`. A spec-text PR uses the issue's linked development branch
and leaves the issue open.

The CLI synchronizes after local transitions, including blocked outcomes, and
after publication and merge. If synchronization fails after the local action,
the ledger keeps the recorded outcome and the command exits 1. Resolve the
reported prerequisite and run `factory sync SPEC-NNN` to reread the ledger and
remote state and continue reconciliation. The explicit command exits 0 on
completion, 1 on refusal or failure and 2 for invalid usage.
