# Dispatch v1 archive

The old engine is available on `main` at the commits below. Dispatch v2 does not read or migrate legacy runtime files.

| Feature | Purpose | Path on `main` | Last `main` commit |
| --- | --- | --- | --- |
| Session stop hook | Notified the job engine when an agent exited. | `.claude/hooks/hub-stop.js` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| add-repo | Connected to or updated the old cross-repo Markdown tracker. | `.claude/skills/add-repo/SKILL.md` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| add-repo | Connected to or updated the old cross-repo Markdown tracker. | `.claude/skills/add-repo/references/formats.md` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| dispatch | Connected to or updated the old cross-repo Markdown tracker. | `.claude/skills/dispatch/SKILL.md` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| done | Connected to or updated the old cross-repo Markdown tracker. | `.claude/skills/done/SKILL.md` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| cli.integration.test.js | Exercised the retired engine or legacy API. | `cli.integration.test.js` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| CLI | Reported cross-repo work and operated the old workflow. | `cli.js` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| Legacy server options | Documented the old listener and API settings. | `dashboard/env.example` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| Terminal event capture | Classified terminal output and built searchable session history. | `dashboard/eventPipeline.js` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| eventPipeline.test.mjs | Exercised the retired engine or legacy API. | `dashboard/eventPipeline.test.mjs` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| PTY and WebSocket dependencies | Installed `@xterm/*`, `node-pty`, and `ws` and ran the native build in `postinstall`. | `dashboard/package.json` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| server.integration.test.mjs | Exercised the retired engine or legacy API. | `dashboard/server.integration.test.mjs` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| Job and session API | Ran and streamed PTY sessions and served old workflow endpoints. | `dashboard/server.js` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| Old dashboard shell | Routed the job, loop, plan, terminal and schedule screens. | `dashboard/src/App.jsx` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| Activity Bar | Rendered controls or information for the former dashboard. | `dashboard/src/components/ActivityBar.jsx` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| Activity Feed | Rendered controls or information for the former dashboard. | `dashboard/src/components/ActivityFeed.jsx` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| Activity Timeline | Rendered controls or information for the former dashboard. | `dashboard/src/components/ActivityTimeline.jsx` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| Agent Icon | Rendered controls or information for the former dashboard. | `dashboard/src/components/AgentIcon.jsx` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| Agent Model Picker | Rendered controls or information for the former dashboard. | `dashboard/src/components/AgentModelPicker.jsx` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| All Tasks View | Rendered controls or information for the former dashboard. | `dashboard/src/components/AllTasksView.jsx` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| Dispatch Settings Row | Rendered controls or information for the former dashboard. | `dashboard/src/components/DispatchSettingsRow.jsx` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| Dispatch View | Rendered controls or information for the former dashboard. | `dashboard/src/components/DispatchView.jsx` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| Job Detail View | Rendered controls or information for the former dashboard. | `dashboard/src/components/JobDetailView.jsx` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| Jobs View | Rendered controls or information for the former dashboard. | `dashboard/src/components/JobsView.jsx` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| Loop Detail View | Rendered controls or information for the former dashboard. | `dashboard/src/components/LoopDetailView.jsx` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| Loop Review Panel | Rendered controls or information for the former dashboard. | `dashboard/src/components/LoopReviewPanel.jsx` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| Loops View | Rendered controls or information for the former dashboard. | `dashboard/src/components/LoopsView.jsx` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| Plans View | Rendered controls or information for the former dashboard. | `dashboard/src/components/PlansView.jsx` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| Progress Timeline | Rendered controls or information for the former dashboard. | `dashboard/src/components/ProgressTimeline.jsx` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| Repo Status | Rendered controls or information for the former dashboard. | `dashboard/src/components/RepoStatus.jsx` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| Results Panel | Rendered controls or information for the former dashboard. | `dashboard/src/components/ResultsPanel.jsx` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| Schedules View | Rendered controls or information for the former dashboard. | `dashboard/src/components/SchedulesView.jsx` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| Skills Selector | Rendered controls or information for the former dashboard. | `dashboard/src/components/SkillsSelector.jsx` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| Status View | Rendered controls or information for the former dashboard. | `dashboard/src/components/StatusView.jsx` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| Swarm Detail | Rendered controls or information for the former dashboard. | `dashboard/src/components/SwarmDetail.jsx` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| Swarm Panel | Rendered controls or information for the former dashboard. | `dashboard/src/components/SwarmPanel.jsx` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| Terminal Panel | Rendered controls or information for the former dashboard. | `dashboard/src/components/TerminalPanel.jsx` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| api Fetch Setup | Provided old dashboard state, polling, formatting or transport. | `dashboard/src/lib/apiFetchSetup.js` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| constants | Provided old dashboard state, polling, formatting or transport. | `dashboard/src/lib/constants.js` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| filter Utils | Provided old dashboard state, polling, formatting or transport. | `dashboard/src/lib/filterUtils.jsx` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| loop Constants | Provided old dashboard state, polling, formatting or transport. | `dashboard/src/lib/loopConstants.js` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| polling Intervals | Provided old dashboard state, polling, formatting or transport. | `dashboard/src/lib/pollingIntervals.js` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| status Config | Provided old dashboard state, polling, formatting or transport. | `dashboard/src/lib/statusConfig.js` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| use Agent Models | Provided old dashboard state, polling, formatting or transport. | `dashboard/src/lib/useAgentModels.js` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| use App Navigation | Provided old dashboard state, polling, formatting or transport. | `dashboard/src/lib/useAppNavigation.js` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| use Job Metrics | Provided old dashboard state, polling, formatting or transport. | `dashboard/src/lib/useJobMetrics.js` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| use Polling | Provided old dashboard state, polling, formatting or transport. | `dashboard/src/lib/usePolling.js` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| use Search | Provided old dashboard state, polling, formatting or transport. | `dashboard/src/lib/useSearch.js` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| use Session Store | Provided old dashboard state, polling, formatting or transport. | `dashboard/src/lib/useSessionStore.js` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| use Settings | Provided old dashboard state, polling, formatting or transport. | `dashboard/src/lib/useSettings.js` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| use Skills | Provided old dashboard state, polling, formatting or transport. | `dashboard/src/lib/useSkills.js` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| use Terminal | Provided old dashboard state, polling, formatting or transport. | `dashboard/src/lib/useTerminal.js` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| worker Utils | Provided old dashboard state, polling, formatting or transport. | `dashboard/src/lib/workerUtils.js` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| Legacy theme | Styled the old dashboard and terminal. | `dashboard/src/styles/theme.css` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| agent-api.md | Documented the former engine and its interfaces. | `docs/agent-api.md` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| cli-architecture.md | Documented the former engine and its interfaces. | `docs/cli-architecture.md` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| coding-standards.md | Documented the former engine and its interfaces. | `docs/coding-standards.md` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| dashboard-architecture.md | Documented the former engine and its interfaces. | `docs/dashboard-architecture.md` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| dispatch-api-quickref.md | Documented the former engine and its interfaces. | `docs/dispatch-api-quickref.md` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| linear-implementation.sh | Orchestrated repeated agent implementation or review passes. | `loops/linear-implementation.sh` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| linear-review.sh | Orchestrated repeated agent implementation or review passes. | `loops/linear-review.sh` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| parallel-review.sh | Orchestrated repeated agent implementation or review passes. | `loops/parallel-review.sh` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| parsers.integration.test.js | Exercised the retired engine or legacy API. | `parsers.integration.test.js` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| Markdown engine | Read and mutated task, job and activity Markdown. | `parsers.js` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| parsers.test.js | Exercised the retired engine or legacy API. | `parsers.test.js` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| Recurring scheduler | Stored old recurring agent starts. | `schedules.json` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
| Terminal dashboard | Displayed the cross-repo overview in ANSI. | `terminal.js` | `fb91617b25afecf7599a16632f972c8d90cf8027` |
