# Git hooks

`npm ci` runs `prepare`, which sets `core.hooksPath` to `.githooks/` (a no-op outside git). The hooks need only `git` and `node`.

- `pre-commit` refuses: a commit on `main` or `develop` (a detached HEAD is allowed); a staged file
  above 20480 bytes (`package-lock.json` is exempt); a staged `.env*` file (except `.env.example`);
  text that looks like a secret (private key, GitHub token, Anthropic key, AWS access key,
  hard-coded credential; the message names the file and kind, not the text); and a lint
  suppression or `@ts-nocheck` in a `.ts`, `.tsx`, `.js` or `.mjs` file.
- `commit-msg` refuses a header that is not `type(scope)!: subject` (types: `feat`, `fix`, `docs`,
  `test`, `chore`, `refactor`, `perf`, `ci`, `build`, `revert`, `style`; at most 100 characters;
  git-generated `Merge`, `Revert`, `fixup!` and `squash!` headers pass) and AI attribution
  (a `Co-authored-by:` trailer naming an AI tool, "Generated with" such a tool, or a line starting
  with the robot emoji). Human co-authors are fine.

`git commit --no-verify` skips the hooks. The CI re-runs them over every commit of a pull request
with `node scripts/hooks/check-commit.ts --message <file> --files <path>...` (same lines, exit 1).
