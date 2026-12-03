AGENT_CRIBS_SLUG: scribular

# Dispatch v2

Dispatch is a local React dashboard for cwf. Overview hosts the system map and
vibe-overlay widgets. Staging captures ideas, drafts and reviews specs, and starts
cwf tasks now or on a schedule. Inbox embeds the cwf inbox.

- `config.json` provides defaults. `config.local.json` overrides top-level keys.
  Keep checkout paths, personal configuration, and secrets out of shared files.
- `dashboard/server.js` mounts Express routes on the loopback listener. Server
  modules live in `dashboard/server/`.
- `dashboard/src/tabs.js` defines the navigation and routes. Use TanStack Query
  for server data, the shared components in `dashboard/src/components/ui/`, and
  the CSS variables in `dashboard/src/styles/tokens.css`.
- `staging/<slug>/draft.md` stores card state. Keep the slug fixed and write
  Markdown files atomically. Local wall-clock timestamps have no timezone suffix.
- cwf owns task state. Dispatch links cards by task ID and reads the
  vibe-overlay snapshot. Use fake CLIs and isolated directories in tests.

Run `yarn test`, `yarn build`, and `yarn test:e2e` from `dashboard/`. See
[README.md](README.md) for setup and [architecture](docs/dashboard-architecture.md)
for data flow. [The archive](docs/archive.md) points to the v1 engine on `main`.
