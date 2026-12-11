# Dispatch v2 architecture

The browser talks to an Express server bound to `127.0.0.1`. `dashboard/server.js` wires the routers, static UI and startup scheduler. No database or embedded terminal.

- `dashboard/server/config.js` overlays `config.local.json` on `config.json`. The browser gets repo names and optional accents, not filesystem paths or CLI arguments.
- `drafts.js` owns private Markdown staging folders. `staging.js` validates input; `titles.js` and `specAgent.js` invoke Claude in the background. Review revisions keep their old specs and append to `feedback.md`.
- `dispatch.js` serializes a card's dispatch with an exclusive lock, writes the repo plan, calls `cwf init`, and logs the result. `scheduler.js` runs overdue starts once at boot and checks every minute. Interrupted dispatches reconcile against the collector; a blocked dispatch needs an explicit retry.
- `cwf.js` invokes `cwf defaults --json`, `cwf health --json`, `cwf repo list --json`, and the vibe-overlay snapshot collector. Live task data stays in cwf. `inbox.js` reads only the inbox access key and never caches the response.
- `widgets.js` compiles the configured JSX on request and maps `uebersicht` to the client shim. Configure only trusted widget directories. Polls and actions pass arguments directly to executables whose real paths are under `widgetDir` or `vibeOverlayDir`. The sole exception is `/usr/bin/python3 -I <script>`, which checks the script's real path against the same roots. The upstream Alerts widget stores acknowledgments for both Dispatch and Übersicht.
- `dashboard/src/tabs.js` is the navigation registry. React Query owns network-backed state; CSS variables in `src/styles/tokens.css` own the palette, spacing and radii. `components/ui/` holds the shared controls; widgets retain their own styling.

## API

| Method | Path under `/api` | Purpose |
| --- | --- | --- |
| GET | `/config` | Configured repos and Organism URL |
| GET | `/cwf/defaults`, `/cwf/health`, `/cwf/repos`, `/cwf/system`, `/cwf/sre`, `/cwf/tasks/:repo/:taskId`, `/cwf/snapshot` | Defaults, Layer 0/daemon health, repo profiles, aggregated system observability, per-workflow SRE issues/work/outcomes, task execution trace, and task snapshot |
| POST | `/widgets/run` | Run an authorized widget command |
| GET | `/inbox-url` | Inbox URL or `null` |
| GET, POST | `/drafts` | List cards or capture `{idea}` |
| PATCH | `/drafts/:slug` | Edit idea, title, mode, repo or needs; `start_at: null` cancels a schedule |
| GET | `/drafts/:slug/specs/:v` | Read an immutable spec version |
| POST | `/drafts/:slug/spec`, `/drafts/:slug/spec/cancel` | Start or cancel spec drafting |
| POST | `/drafts/:slug/feedback` | Request a revision with `{comments: [{quote, text}], note}` |
| POST | `/drafts/:slug/dispatch` | `{repo, start_at?}`; `{}` retries a blocked dispatch after checking cwf |

Legacy files were not migrated. See [archive](archive.md).
