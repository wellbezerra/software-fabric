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

`new`, `status`, `approve`, and `submit` print status JSON. Gate logs and diagnostics go to
stderr. Exit 1 also indicates a refusal. Exit 2 reports usage errors or unreadable
required inputs.
