# Dispatch Overseer design reference

Open these HTML files locally after the normal dashboard dependency setup (`cd dashboard && yarn install`). The prototypes share the dashboard’s installed p5.js. They render offline once dependencies are installed. The spec and pull request links open GitHub.

| View | What it preserves |
| --- | --- |
| [Review layout](review.html) | The selected layout from the design review, populated from merged PR #105. The prototype places archived request history first. The shipped TaskDetail places operator requests and reply input at the bottom. |
| [Incoming request](request.html) | Simulated request and choice-first reply flow without a top bar. No live replies are sent. |
| [Phase timelines](phases.html) | Three recorded CWF phase histories with labels on hover and the marker fixed on the latest session. |
| [Model and service status](status.html) | Provider marks and model icons for Terra, Sol, Opus, and Sonnet. The service states are simulated. |
| [Task status symbols](status-symbols.html) | The task detail’s status glyphs beside a lighter-stroke option. |
| [Cumulative token cost](cost.html) | Estimated cost from AgentsView usage matched to the 18 recorded phase sessions of merged PR #105. The horizontal line is the mean of cumulative checkpoints for that run. |
| [Spec and pull request links](links.html) | The real spec and pull request destinations for merged PR #105. |
| [Wall clock and agent time](time.html) | CWF task creation to merged, and the summed duration of 18 recorded phase sessions for PR #105. Subagent time is only represented when included in a recorded phase session. |
