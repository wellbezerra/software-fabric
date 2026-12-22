# Local workflow

Use the factory CLI from a repository checkout. It starts disarmed. With
`armed: true` in `factory.yaml`, `new` creates a draft and its ledger event,
`next` issues an assignment, and `submit` processes its result. `status`
verifies the ledger and reports its state, tip, latest validation round, and
whether the factory is armed. It also works while disarmed.

```sh
node scripts/factory.ts new SPEC-014 local-example --title 'Local example' --milestone M2 --issue 42
node scripts/factory.ts status SPEC-014
# Edit the draft and send the challenge JSON to the owner.
node scripts/factory.ts challenge SPEC-014
# Pipe the external signer’s token output into node scripts/factory.ts approve SPEC-014.
node scripts/factory.ts next SPEC-014 --rail openai
# Run the assigned role and save its result.v1 JSON at the packet's result_path.
node scripts/factory.ts submit SPEC-014
# Repeat next and submit for validation and PR review as the ledger advances.
```

The owner signs the exact challenge JSON bytes (no trailing line feed) with Ed25519
outside the checkout. Bytes and signature are unpadded base64url joined with a period.
The challenge expires after 15 minutes and includes the ledger tip, exact spec digest,
and ordered protected paths.

The trusted factory process sets `FACTORY_OWNER_PUBLIC_KEY` to an absolute path
to the owner's Ed25519 public key in PEM format outside the checkout. Keep the
private key in the external signer. Supply the token only on stdin, with at most one terminal
newline. The factory verifies the signature and scope under the ledger lock and
records the spec digest on the approved event. Consuming the draft tip prevents
a replay from appending another approval.

Both `next` and `submit` refuse spec bytes that differ from the approved
digest, including changes to protected paths. Historical approval records without
a digest still verify as ledger history, but cannot start or advance work. PR
review approval moves the spec to `awaiting_merge`.

`next` prints a `packet.v1` object and stores it at
`.factory/packets/<id>/<tip>.json`, using the default rail from `models.yaml`
without `--rail`. A repeat at the same tip and HEAD reuses the packet. Put the matching result at the packet's
`result_path`, `.factory/results/<id>/<tip>.json`.

`submit` checks the assignment and result before running `gate:fast` for
implementation or `gate:full` for validation. A validation delivery can include
separate commits confined to that spec's acceptance directory; the factory tests
the exact delivery SHA. A blocked outcome records the attempt and exits 1. Use
`submit SPEC-NNN --failure implementation` or `--failure test` to classify a
blocked validation.

## Update packet

When drive finds that a spec in `reviewing` or `awaiting_merge` conflicts with develop, the factory
appends `implementing` with `update` `{develop_sha, files}` (role `planner`, model and tool `factory`,
`sha` the reviewed head). In that state `next` issues an implementer packet that carries the same
`update`, with `base_sha` the head and `writes` only the `update` files; a budget raise does not change
it. The factory starts the merge of `develop_sha` before the session; the implementer resolves the files,
runs `git add` and `gate:fast` and commits once; a wider fix commits nothing and reports BLOCKED. `next` and `submit` refuse the
delivery before any gate or ledger write, with a message starting `update delivery`, unless:

- a READY delivery is a merge commit with parents `base_sha` then `develop_sha`; outside the writes every
  path at HEAD (presence included) equals git's automatic merge of the parents; `tests/acceptance/SPEC-NNN`
  equals the first parent's; the result declares no deviations; the subject starts with `chore(SPEC-NNN): merge develop`, else the refusal is
  `update delivery commit subject must start with "chore(SPEC-NNN): merge develop"`;
- a BLOCKED delivery leaves HEAD at `base_sha`, a clean checkout and no merge in progress.

`submit` then runs `gate:full` at the merge commit and appends `implementing` to `reviewing` (exit 0 and
READY) or `blocked`, with the gate, exit code, `sha`, `update` and the last full-gate round. It starts no
validation round. A blocked update recovers only with `--recover implementation`, whose delivery starts a
counted validation round. The PR reviewer and every later validator must differ from each update
implementer's model too.

## Recover a blocked spec

A blocked spec resumes only through `next --recover test|implementation [--rail <rail>]`; without
`--recover`, `next` and `submit` refuse in `blocked`, and `--recover` is refused in any other state.
The class must match the block: a budget block is refused (only an owner raise recovers it); a block
classified `test` or `implementation` accepts only that class; an unclassified block from `validating`
accepts either; a block from `implementing` accepts only `implementation`.

- `--recover test` issues a validator packet that writes only `tests/acceptance/SPEC-NNN/**`. Its model
  must differ from the implementer's, checked at issue and at submit. It may equal an earlier validator's
  model: the recovery is a fresh session (new validator assignment, changed HEAD). The delivery must change only the acceptance
  directory and move HEAD.
- `--recover implementation` issues an implementer packet with the spec's Expected files and the normal
  write checks.
- The packet carries `recover`. Plain `submit` then appends two events in one locked write: the recovery
  transition (`blocked` to `validating` with a fresh validator assignment, the delivered HEAD and the next
  round, or `blocked` to `implementing`) and the normal outcome with its gate. If the second event
  cannot be written, neither is.
- `--recover test --escalate` (owner's choice, never automatic) issues the validator packet with the
  selected rail's `tiers.large` model from `models.yaml` instead of the rail's validator model; the rail is
  unchanged and the packet records `escalated: true`. The implementer independence rule still applies to that
  model: if it equals the implementer's model, `next` exits 1 naming it and
  writes nothing. A stored packet for the same tip is never reused with a different model: rerun with the
  same options or `next` refuses with a conflicting stored assignment. `--escalate` without
  `--recover test` exits 2, and so does a repeated `--escalate`. A rail without `tiers.large` fails the
  `models.yaml` check (exit 1) and writes nothing. Once an escalated packet is stored for the tip, a plain
  `next --recover test` refuses with a conflicting stored assignment and writes nothing, and bare `next`
  refuses because the spec is blocked. Only `submit` checks the result against the stored escalated
  packet. Without the flag nothing changes.
- `--recover` without a value or with an unknown class exits 2.

`new`, `status`, `approve`, and `submit` print status JSON. Gate logs and diagnostics go to
stderr. Exit 1 also indicates a refusal. Exit 2 reports usage errors or unreadable
required inputs.

## Context

`node scripts/factory.ts context SPEC-NNN [--fields field,field]` prints a compact snapshot of the
latest verified transition (`schema`, `spec`, `issue`, `state`, `tip`, `round`, `ts`) without parsing
history yourself. It never writes. See `docs/contracts.md` for the checkpoint file the factory
publishes after each transition.

## Models root

`next`, `run` and `submit` read the `models.yaml` of the checkout they run in. When drive calls them it passes its own root as the models root, so the spec worktree file never decides a model (SPEC-046).
