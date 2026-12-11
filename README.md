# Code Arcade

A retro quiz pane for the wait while Claude works. When a turn in auto mode runs longer than
`delaySeconds` (45 by default), the arcade pops up and alternates between two stages:

- **Your codebase**: a small model (`haiku` by default) reads a random excerpt of a tracked source
  file and asks one multiple-choice question about what it does or why. After you answer, it shows
  the lines that prove it.
- **Algorithm dungeon**: LeetCode-style puzzles on complexity, data structures and language traps.

Right answers earn XP (codebase questions are worth more, streaks add a bonus). XP, accuracy and
best streak are kept across sessions and set your rank, from SCRIPT KIDDIE to KERNEL WIZARD.

Open it any time with `/arcade`. Hotkeys: `a`–`d` answer, `n` next, `q` quit.

Settings: `delaySeconds`, `onlyInAutoMode` (turn off to pop up in any mode) and `questionModel`.
Each codebase question is one small model call, counted in the session's cost.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install code-arcade --marketplace JJHaynes/code-arcade
```

From a shell:

```
claude plugin install code-arcade --marketplace JJHaynes/code-arcade
```

Answer `y` to add the marketplace, then pick a scope (user scope loads it in every session).

In the Claude desktop app, where `/plugin` does not run: click + next to the prompt box, then
Plugins, Add marketplace with `JJHaynes/code-arcade`, then Add plugin.

## License

MIT
