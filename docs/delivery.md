# Deliver a validated spec

Run `factory publish SPEC-NNN` in the clean, validated spec branch. With
`armed: true`, set `github.owner`, `github.repo` and the numeric `github.appId`
in `factory.yaml`. The checked-out repository's `origin` must match. The trusted
launcher supplies the short-lived GitHub App installation token through
`GITHUB_APP_TOKEN`. The App needs access to the configured repository with
Contents, Issues, Pull requests and Checks write permissions and Actions read access.
Publication pushes the exact validated commit without force and creates or
reuses its pull request into `develop` with `Closes #N`.

After a push, GitHub may still report the previous commit on an existing pull request.
If both the branch and the PR had that exact commit before the push, publication can
read the PR again after 250, 500 and 1000 ms. Each retry verifies the remote branch
still points to the validated commit. No push is repeated. Publication requires an exact
match and stops on a changed identity, closed PR, API error or persistent mismatch.

Submit the independent PR review with the published PR number and approved
head, then run `factory merge SPEC-NNN`. Merge verifies the ledger's validation,
full gate and independent approval at that head, plus GitHub Actions' successful
`gate` and `commits` checks from the repository's CI workflow. It posts
`factory/merge-gate` at that SHA, requests a protected merge commit (not a squash, so the reviewed
commits reach `develop` unchanged) conditioned on the SHA, and records the verified merge in the ledger. It then closes the spec's issue as completed if
GitHub left it open (the factory closes the issue itself after a verified merge; GitHub does not close it for this App merge); if the issue cannot be closed or
verified closed, the command exits 1 with `Merged, but issue #N is still open`, and the merge and
ledger stand. Rerunning the command retries only the close.

A head that is a green update (see docs/workflow.md) is accepted by `publish` and `merge` without a new
validator session: the ledger must hold an earlier independent VALIDATED full gate, an update implementer
that is READY with a green `gate:full` at exactly this head, and a PR review on this head by a model
different from every implementer. Any other head still needs validation at HEAD. `factory publish` and
`factory merge` run directly make no develop check; `factory drive` does (docs/drive.md).

If GitHub or the ledger write is interrupted, retry the same command from the same
validated checkout; the factory verifies the branch, PR and merge state first. A
conflicting PR or changed head needs resolution. The commands return 0 on completion, 1 on
refusal and 2 for invalid usage.

When CI ran more than once on the reviewed head, merge uses the current run: the run of
`ci.yml` for the head with the highest `run_number`. The checks of older runs are
superseded and ignored, green or red. To run CI again on the same head, close and reopen the
pull request, or re-run the workflow; a re-run keeps its run and number. The current run must
have exactly one `gate` and one `commits` check, both successful, otherwise merge refuses with
`Required GitHub Actions check <name> is missing, ambiguous or unsuccessful`. When both pass but
the run itself is not successful, merge refuses with
`CI run <run_number> of the reviewed head is not successful`.
