# Palace

- Every user action in the web UI is a `UserCommand` (`apps/web/src/commands/Commands.ts`). A component lists its commands in one function of its model/props, and that list drives its palette entries (`reads.commands` with `report` + `onChange: invocationFor(scope, Message)`), its keyboard shortcuts (`shortcutRows`), and its buttons (send `command.message`). Never wire a button or key to a message that is not in the list.
- App-wide commands (navigation, theme, per-deck actions) live in `appCommands` in `apps/web/src/App.ts`.
- Use Effect and Bun built-ins before writing utilities; prefer Effect when both exist.
- Deploy with `bun run deploy` (stage `prod`). Secrets live only in `.env` and `.alchemy/`.
