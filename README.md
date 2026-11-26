# render-progress

A live progress bar above Claude Code's prompt for every long job you run (renders, bakes, trainings, uploads), in
any session and any project, and one notification (desktop, and a push to your phone where Claude Code can send one)
when a job finishes, fails, dies or stalls.

Jobs report themselves by writing `~/.claude/progress/<id>.json`. From Node:

```js
const { job } = await import(path.join(os.homedir(), ".claude/progress/progress.mjs"));
const p = job("my_render", 780, { unit: "frames" });
p.tick(i + 1);
p.finish("30 MB"); // or p.fail("why")
```

From a shell: `node ~/.claude/progress/progress.mjs <id> <done> <total> [title]`, then `... <id> finish`.
The time left is from the pace of the last few minutes. A job whose process is gone shows as died; one with no step for ten steps' time (at least five minutes) as stalled.

`/progress` lists the jobs; `/progress clear` removes the finished ones.

## Install

At the prompt of a terminal session:

```
/plugin install render-progress --marketplace akella/claude-progress
```

Answer `y` to add the marketplace, then pick a scope (user: every session). From a shell:

```
claude plugin install render-progress --marketplace akella/claude-progress
```

In the desktop app, where `/plugin` does not run: click + next to the prompt box, then Plugins, Add marketplace with
`akella/claude-progress`, then Add plugin.

The mod puts the writer, `~/.claude/progress/progress.mjs`, in place itself when a session starts.
