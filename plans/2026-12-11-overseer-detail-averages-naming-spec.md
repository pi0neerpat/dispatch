# Overseer detail: time averages, real-time cost axis, readable names
Status: draft for cwf; Date: 2026-12-11

## Summary
- **What:** The Overseer workflow detail shows the average wall clock and agent time next to this workflow's times, draws the cost chart against real time, and shows workflow names without the date and hyphens.
- **Why:** Patrick cannot tell whether a workflow is slow without an average to compare against, the cost chart hides idle stretches, and names like `20261121-feat-menubar-appearance` are hard to read.
- **User-visible change:** new yellow average markers on the two time bars; the cost line now has flat stretches where nothing ran; names read `feat menubar appearance`.
- **Size / risk:** S. Risk: the average endpoint gets slower because it must read every finished workflow's timing.
- **Needs from Patrick:** the decisions below (defaults are set).

## User workflow
```mermaid
flowchart LR
  A[Open Overseer tab] --> B[See workflow cards with readable names]:::changed
  B --> C[Open a workflow]
  C --> D[Title shows readable name]:::changed
  C --> E[Time bars show yellow average markers]:::new
  C --> F[Cost chart spaced by real time, idle gaps flat]:::changed
  classDef new fill:#d4f4dd,stroke:#2d8a4e
  classDef changed fill:#fff3c4,stroke:#b58900
```
**UX impact:**
- Two new yellow dashed markers with time labels; nothing to click.
- The cost line changes shape: points move to their real times.

---

## Intent (why users need it; who)
Patrick uses the Overseer detail page to judge one cwf workflow at a glance. Request (2026-12-11):
1. Add a vertical yellow bar with its time on the wall clock and agent time bars, showing the average for each, in the same color and style as the average on the token cost chart.
2. The token cost chart is missing empty time.
3. Better workflow names: drop the leading date, replace hyphens with spaces.

## Dispatch state today (with file refs)
- Time bars: `timeComparison()` in `dashboard/src/overseer/taskDetailCanvas.js:252`. Two rows (`wall`, `agent`) from `metrics` in `dashboard/src/overseer/TaskDetail.jsx:88-93`. Bar length is `seconds / max(seconds)`; no average.
- Cost average style: `chart()` in `taskDetailCanvas.js:161`. The mean is a dashed line (`setLineDash([4, 4])`, stroke `colors.focus` = `--overseer-review-focus`) plus a 10px label in `colors.focus` (`taskDetailCanvas.js:182-187, 205-208`).
- Cost x-axis: points are spaced evenly by index (`left + (right - left) * (index + 1) / series.length`, `taskDetailCanvas.js:193`). Points come from `costByPhase()` (`TaskDetail.jsx:28-45`), one per finished phase session, so idle time between sessions has no width.
- Average endpoint: `GET /overseer/workflow-cost-average` returns `{ averageCostUsd, workflowCount }` (`dashboard/server/overseerTasks.js:300`). It uses cached receipt cost when present and skips reading detail for those workflows (`overseerTasks.js:278-287`).
- Timing telemetry: `wallSeconds`, `agentSeconds`, `sessions[].start/end` (seconds since creation) in `overseerTasks.js:181-200`.
- Names: `task.name` from the cwf snapshot, shown raw on cards (`dashboard/src/tabs/OverseerTab.jsx:72,78`), the canvas title (`TaskDetail.jsx:175`) and the mirror `<h2>` (`TaskDetail.jsx:224`). Real names look like `20261121-feat-menubar-appearance`.

**Missing:** average wall and agent seconds; a time-based cost x-axis; a display-name helper.

## Goals / Non-goals / Anti-goals
**Goals:** the three requested changes on the detail page and cards.
**Non-goals:** changing how averages are chosen (same workflow set as the cost average); new chart axes, ticks or legends.
**Anti-goals:** do not rename anything in cwf state, task IDs, URLs or API keys; display only. Do not add a new color: reuse `colors.focus`.

## Requirements
- **R1** `GET /overseer/workflow-cost-average` also returns `averageWallSeconds` and `averageAgentSeconds`: the mean over the same finished workflows that feed `averageCostUsd`, counting only workflows with a finite value for that field. `null` when none.
- **R2** Each time bar row draws a vertical dashed marker in `colors.focus` (same dash and stroke as the cost mean line) at the average's position, with the average formatted by `duration()` as a 10px `colors.focus` label next to the marker. The bar scale includes the averages so the marker always fits inside the bar.
- **R3** When an average is `null`, its marker and label are not drawn; the bar renders as today.
- **R4** The mirror (screen reader) section states both averages in text, e.g. "Average wall clock 3h 10min. Average agent time 1h 5min."
- **R5** The cost chart's x position is proportional to elapsed time from workflow creation to the wall clock end (the same span as the phase timeline). Stretches with no sessions show as a flat line at the last cost. The cost mean line and labels stay as today.
- **R6** A display name helper strips a leading date (`YYYYMMDD-` or `YYYY-MM-DD-`) and replaces hyphens with spaces, e.g. `20261121-feat-menubar-appearance` → `feat menubar appearance`. A name with no date only loses its hyphens. A name that would become empty falls back to the raw name.
- **R7** The helper is used for card labels and their `aria-label`, the detail canvas title and the mirror `<h2>`. Task IDs, keys and API paths stay raw.

## Acceptance scenarios
- **AS1** (automated, `log/db/state`) Given fixture workflows with known wall/agent seconds, when `/overseer/workflow-cost-average` is requested, then it returns the expected `averageWallSeconds` and `averageAgentSeconds`, and `null` when no finished workflow has the field. Covers R1. Extend `dashboard/server/overseerTasks.test.mjs` near line 208.
- **AS2** (automated, `ui-script`) Given the e2e fixture with averages, when the detail opens, then a Playwright screenshot of the time bars shows a yellow dashed marker and label on each row, and the mirror text contains both averages. Given averages are `null`, then no marker is drawn. Covers R2, R3, R4. Add to `dashboard/e2e/overseer.spec.js`; record the screenshot with `cwf screenshot`.
- **AS3** (automated, `log/db/state` + `ui-script`) Given a series with a long idle gap between two sessions, when x positions are computed, then the gap's width is proportional to its duration (unit test of the position helper), and the e2e screenshot shows a flat segment. Covers R5.
- **AS4** (automated, `log/db/state`) Unit test of the name helper: `20261121-feat-menubar-appearance`, `2026-12-11-overseer-cost`, `plain-name`, `20261121-`. Covers R6.
- **AS5** (automated, `ui-script`) Given the e2e fixture, when the Overseer tab opens, then the card text and the detail `<h2>` show the readable name. Covers R7.
- **AS6** (automated, `ui-script`) Existing `yarn test`, `yarn build` and `yarn test:e2e` pass. Baseline rule: a failure `origin/main` reproduces at the same step does not block; list it in the PR under "Pre-existing failures (tracked separately)" with the main log. E2E assertions that match the raw workflow name may change to the readable name.

## Design notes
- **Server:** in the average loop, read `wallSeconds`/`agentSeconds` from the detail telemetry. The cached-receipt shortcut currently skips detail; the implementer either reads timing for those too or caches it the same way. Keep the 4-worker concurrency.
- **Client:** `TaskDetail.jsx` passes `meanWallSeconds`/`meanAgentSeconds` on the metrics rows. `timeComparison()` scales by `max(seconds, average)` and draws the marker after the bar.
- **Cost x-axis:** derive each checkpoint's elapsed seconds from its timestamp and the creation time (session `startAt` minus `start`, or add `createdAt` to telemetry). Scale by `wallSeconds`, as `timeline()` does at `taskDetailCanvas.js:226`. Draw horizontal-then-vertical steps or straight segments; flat stretches must be visible.
- **Name helper:** small function in `dashboard/src/overseer/` (for example `displayName.js`), one regex for the date and `replaceAll('-', ' ')`.
- **Migration:** none.
- **Spec author's calls:** reuse the cost average endpoint instead of a new route (one request, one workflow set); readable names also on cards because the request says "naming for workflows", not only the detail page.

## Dependencies and security check
**New dependencies: none.**

## Out of scope
- Average markers on the phase timeline.
- Renaming workflows in cwf.

## Decisions for Patrick (with recommended default)
1. Apply readable names on the Overseer cards too, not just the detail page? **Default:** yes.
2. Keep the change-type word (`feat`, `fix`) in the name? **Default:** yes, only drop the date and hyphens.
3. Technical reviewer? **Default:** cubic.

## Size
**S, about half a day.** One PR.
