# factory run sandbox

The generated settings enable Claude Code's OS sandbox (`enabled`, `failIfUnavailable`,
`allowUnsandboxedCommands: false`, `autoAllowBashIfSandboxed`, no allowed network domains). The
session needs `node` and `npm` to run gates, and prefix rules such as `Bash(git push:*)` alone
cannot stop `node -e` from doing the same thing. The sandbox derives its file restrictions from the
deny rules (`.env*` reads) and blocks the network, so a push or fetch fails below the shell.
If the sandbox is unavailable the session does not start and the run fails.
`--timeout-minutes` accepts integers from 1 to 1440.
