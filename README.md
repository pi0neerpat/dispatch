# Dispatch v2

A local dashboard for cwf. **Overview** shows the workflow map and vibe-overlay widgets. **Staging** turns ideas into versioned specs and immediate or timed cwf tasks. **Inbox** embeds cwf's inbox and offers a separate window if embedding fails.

## Run

Install Node.js 24+ and enable Corepack. From `dashboard/`, run `yarn install`, `yarn build`, then `yarn start`. Open `http://127.0.0.1:3747`. For development, use `yarn dev` and open the Vite URL. Do not expose the server to a network.

Create a `config.local.json` at the repository root with your setup, for example:

```json
{
  "repos": [{ "name": "my-app", "path": "../my-app" }],
  "vibeOverlayDir": "../vibe-overlay",
  "cwfBin": "~/.local/bin/cwf",
  "claudeBin": "~/.local/bin/claude"
}
```

Local keys override defaults in `config.json`. Relative paths resolve from the Dispatch checkout; paths beginning with `~/` resolve from your home. CLI paths must resolve to absolute paths. Additional settings: `widgetDir` (the Übersicht widgets directory by default), `cwfStateRoot` (parent of `workflows/`), `stagingDir`, `port`, `inboxPort`, `organismPort`, optional repo `color`, and optional repo `cwfInit` argument list. Only configure trusted widget directories and repo arguments.

Dispatch calls `cwf init --reviewer cubic --start` (CWF v2 is the default engine and inherits `codex_home`, `codex_homes`, and `phase_harness` from `cwf repo`). Repo checkouts must satisfy cwf's branch and task rules. Use `cwf inbox` to serve the inbox. To install Dispatch as a login service on macOS, first build the dashboard, then run `./launchd/install.sh`.

## Test

From `dashboard/`: `yarn test`, `yarn build`, `yarn playwright install chromium`, and `yarn test:e2e`. Tests use isolated temporary paths and fake CLIs; they do not start live cwf tasks or change live widgets.

See [architecture](docs/dashboard-architecture.md) for data ownership and APIs, and [archive](docs/archive.md) for the former engine on `main`.
