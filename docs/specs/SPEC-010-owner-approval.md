---
id: SPEC-010
title: One-time owner approval for the exact spec
milestone: M2
issue: 13
kind: factory
risk: high
protected_paths: []
flags: []
depends_on: [SPEC-008, SPEC-009]
deferred_proofs: []
budget: default
---

# SPEC-010: One-time owner approval for the exact spec

## Objective

Require verifiable owner consent to the exact draft, including its protected paths, before the workflow assigns implementation.

## Context

Issue #13 and R-12. Use an external owner signer and a trusted local factory process. Agents cannot supply the trust anchor. The owner has approved this scope under the standing instruction for M2 through SPEC-013.

## Domain rules

- factory challenge SPEC-NNN validates the spec and verified draft and prints a single JSON object with schema "approval.v1", spec, issue, tip, digest (lowercase SHA-256 of exact spec bytes), protected_paths in declared order, nonce (32 random bytes as lowercase hex) and expires (integer Unix seconds 900 seconds ahead). No state writes.
- Owner signs the exact challenge JSON bytes (without trailing LF) outside the checkout using Ed25519. Token is base64url(payload).base64url(signature) with no padding. factory approve SPEC-NNN reads one bounded token from stdin, allowing one terminal newline. No token argument. Read the trusted public key as PEM from the absolute file named by FACTORY_OWNER_PUBLIC_KEY outside the checkout. Never read a private key or print or persist a token.
- Fail closed on invalid signature, encoding, schema, expiry, identity, digest, protected paths or tip. Verify against current draft under ledger serialization and use the existing armed check. The transition consumes the tip, so concurrent submissions and replays cannot advance twice. Print approved status JSON. Keep existing CLI exit conventions.
- Store scope_sha256 on approved events. Check current bytes before next and submit, including for internal approval fixtures. Bind trusted internal approvals to the current bytes as well. Keep historical ledger verification compatible, but refuse unbound legacy scope for workflow advancement. Only the trusted orchestrator may call internal functions. No public bypass.

## Acceptance criteria

### AC1: Scope

- Given a valid draft with protected paths
- When challenge runs twice
- Then the identity, SHA-256 digest, tip and protected paths agree and nonces differ
- layer: integration
- proof: compare CLI results and ledger bytes in temporary repositories

### AC2: Approval

- Given a matching owner-signed token
- When approve consumes stdin
- Then one approved event binds the exact scope and next can assign implementation
- layer: integration
- proof: compare CLI results and ledger bytes in temporary repositories

### AC3: Authentication

- Given missing key, malformed input, another signer or altered payload
- When approval is attempted
- Then history is unchanged and diagnostics contain no token
- layer: integration
- proof: compare CLI results and ledger bytes in temporary repositories

### AC4: Freshness

- Given an expired token or a changed draft, protected list, tip or ID
- When approve runs
- Then each fails before any append
- layer: integration
- proof: compare CLI results and ledger bytes in temporary repositories

### AC5: Single use

- Given two callers with the same valid token
- When they race and a third retries
- Then exactly one succeeds and one approval exists
- layer: integration
- proof: compare CLI results and ledger bytes in temporary repositories

### AC6: Drift

- Given a previously approved draft
- When scope changes before next or submit
- Then the CLI refuses without gates or advancement
- layer: integration
- proof: compare CLI results and ledger bytes in temporary repositories

### AC7: Disarmed

- Given a signed challenge and armed false
- When approve runs
- Then no state changes and no secret is printed
- layer: integration
- proof: compare CLI results and ledger bytes in temporary repositories

## Contracts and interfaces

- node scripts/factory.ts challenge SPEC-NNN and approve SPEC-NNN. Use Node crypto and ephemeral keys for tests.

## Expected files

- `scripts/factory.ts`, `src/approval/**`, `src/ledger/**`, `src/workflow/**`, `schemas/ledger-event.v1.json`, `README.md`, `AGENTS.md`
- `tests/unit/approval/**`, `tests/integration/approval/**`, `tests/acceptance/SPEC-010/**` (validator only)

## Non-goals

- Key enrollment, signer service, production approvals, retroactive migration and approval revocation.

## Docs impact

Document trust boundaries, signing and verification, replay and drift handling. Point R-12 at its check and update R-11 tracking.
