# Cost ceiling

A spec's `budget` is a USD number or `default`; `default` reads `factory.yaml` `budgets.<kind>.<risk>`,
else the built-in factory 5, 10, 20 and product 3, 6, 12 (low, medium, high). The ceiling is that base
plus the owner raises in the ledger. Spend is the sum of `cost_usd` in `.factory/runs/SPEC-NNN/`;
a record without one counts 0 and is listed as unmeasured.

- `factory budget SPEC-NNN` prints `base_usd`, `raises`, `raised_usd`, `ceiling_usd`, `spend_usd`,
  `unmeasured_runs`, `unmeasured`, `remaining_usd`. It works disarmed.
- `factory run` refuses at spend >= ceiling. When a session reaches it, the ledger gets `blocked` with
  `failure: budget`, `spend_usd`, `ceiling_usd`, and the run exits 1.
- `factory raise-challenge SPEC-NNN --usd N` prints `budget.v1` (spec, issue, tip, spend_usd, ceiling_usd,
  raise_usd, nonce, expires). Sign it like approval; `factory raise SPEC-NNN` reads the token on stdin and
  records one event with `raise_usd` back to the blocked-from state. Then `next` and `run` again.
- Exit 0 done, 1 refusal, 2 usage. Types: `src/budget/types.ts`.

Codex runs have no reported cost: the factory computes it from `factory.yaml` `prices.<model>` (see `docs/run.md`); without a price the record counts as unmeasured.
