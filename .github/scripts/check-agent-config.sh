#!/bin/bash
# The files a coding assistant reads on start are code: a `.claude/settings.json`
# with a hook, a `.mcp.json`, a `.cursor` or `.vscode` task runs a command on
# every developer's machine the next time the repository is opened. In
# November 2026 teams were backdoored that way, with one edit to
# `.claude/settings.json` in a repository they trusted. This repository keeps
# one such file, `.claude/launch.json`, which names the dev server and nothing
# else; this check fails CI on any other, so that an addition is a reviewed
# change and not a surprise. Run from the repository's root.
set -u
fail=0
say() { echo "::error::$*"; fail=1; }

# every tracked file under an assistant's or an editor's folder, anywhere in the tree
while IFS= read -r f; do
  case "$f" in
    .claude/launch.json) ;;
    *) say "$f: a file an assistant or an editor runs on start is not expected here (only .claude/launch.json is); review it as CI configuration" ;;
  esac
done < <(git ls-files | grep -E '(^|/)(\.claude|\.cursor|\.vscode|\.idea|\.devcontainer|\.gemini|\.codex|\.aider.*)(/|$)|(^|/)\.mcp\.json$|(^|/)CLAUDE\.md$|(^|/)AGENTS\.md$')

# the one file allowed says what it said: a dev server on port 3000, no command of its own
if [ -f .claude/launch.json ]; then
  node -e '
    const j = JSON.parse(require("fs").readFileSync(".claude/launch.json", "utf8"));
    const c = j.configurations ?? [];
    const ok = Object.keys(j).sort().join() === "configurations,version" && c.length === 1 && c[0].name === "web"
      && c[0].runtimeExecutable === "npm" && JSON.stringify(c[0].runtimeArgs) === JSON.stringify(["run", "dev"]) && c[0].cwd === "web"
      && c[0].port === 3000 && Object.keys(c[0]).sort().join() === "cwd,name,port,runtimeArgs,runtimeExecutable";
    if (!ok) { console.log("::error::.claude/launch.json changed: it is expected to name the dev server (npm run dev in web/, port 3000) and nothing else"); process.exit(1); }
  ' || fail=1
fi

# a git hook in the tree (core.hooksPath pointed at it would run on every commit)
while IFS= read -r f; do say "$f: a git hook kept in the repository"; done < <(git ls-files | grep -E '(^|/)\.githooks/|(^|/)hooks/(pre-commit|post-checkout|post-merge|pre-push)')

[ "$fail" = 0 ] && echo "agent and editor configuration: only .claude/launch.json, as expected"
exit "$fail"
