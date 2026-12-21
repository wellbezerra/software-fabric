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

If GitHub or the ledger write is interrupted, retry the same command from the same
validated checkout; the factory verifies the branch, PR and merge state first. A
conflicting PR or changed head needs resolution. The commands return 0 on completion, 1 on
refusal and 2 for invalid usage.
