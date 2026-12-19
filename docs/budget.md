# Cost ceiling

A spec's `budget` is a USD number or `default`; `default` reads `factory.yaml` `budgets.<kind>.<risk>`,
else the built-in factory 5, 10, 20 and product 3, 6, 12 (low, medium, high). The ceiling is that base
plus the owner raises in the ledger. Spend is measured plus estimated. Measured is the sum of `cost_usd`
in `.factory/runs/SPEC-NNN/`. Estimated is `budget.unmeasured_run_usd` from `factory.yaml` (default 1.00,
a non-negative number) for every run without a numeric cost (timeout, unparsable output, no price) and
for every `.json` file there that is unreadable or not a `run-record.v1`. Nothing is skipped silently.
The ceiling check uses the total.

- `factory budget SPEC-NNN` prints `base_usd`, `raises`, `raised_usd`, `ceiling_usd`, `measured_usd`,
  `estimated_usd`, `spend_usd` (the total), `estimated_runs`, `unmeasured_run_usd`, `unmeasured_runs`
  (same count as `estimated_runs`), `unmeasured` (the file names), `remaining_usd`. With estimated runs
  it also writes a warning to stderr. It works disarmed.
- `factory run` holds an exclusive per-spec lock `.factory/locks/SPEC-NNN.lock` (O_EXCL, JSON `pid` and
  `started_at`) from the budget check through writing the run record, so concurrent runs cannot both pass
  the check. A second run refuses with exit 1 naming the lock. A lock whose pid no longer exists
  (`ESRCH`) is reclaimed. An unreadable lock refuses; remove it by hand when no run is active.
  `factory drive` runs through the same path. `factory run` and `factory drive` print the same stderr warning at the budget check when the spec has estimated runs. After 8 run-record name collisions the cost is reported in the error but not recorded.
- `factory run` refuses at spend >= ceiling. When a session reaches it, the ledger gets `blocked` with
  `failure: budget`, `spend_usd`, `ceiling_usd`, and the run exits 1.
- `factory raise-challenge SPEC-NNN --usd N` prints `budget.v1` (spec, issue, tip, spend_usd, ceiling_usd,
  raise_usd, nonce, expires). Sign it like approval; `factory raise SPEC-NNN` reads the token on stdin and
  records one event with `raise_usd` back to the blocked-from state. Then `next` and `run` again.
- Exit 0 done, 1 refusal, 2 usage. Types: `src/budget/types.ts`.

Codex runs have no reported cost: the factory computes it from `factory.yaml` `prices.<model>` (see `docs/run.md`); without a price the record counts as unmeasured.
