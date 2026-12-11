const shortHome = (path) => typeof path === 'string' ? path.replace(/^.*\/(?=\.[^/]+$)/, '~/') : null
const shortSha = (sha) => typeof sha === 'string' && sha.length >= 7 ? sha.slice(0, 7) : null

export function drawSystemMap(s, data) {
  if (!s) return
  const { defaults = null, health = null, repos = null } = data && ('defaults' in data || 'health' in data || 'repos' in data)
    ? data : { defaults: data ?? null }
  const repoDefault = repos?._default ?? null
  const customRepos = repos ? Object.keys(repos).filter((k) => k !== '_default') : []

  const C = {
    you: 'var(--map-you)', cwf: 'var(--map-cwf)', ext: 'var(--map-external)',
    warn: 'var(--map-warning)', line: 'var(--map-line)',
    codex: 'var(--map-codex)', claude: 'var(--map-claude)', hermes: 'var(--map-hermes)',
  }
  const FILL = {
    you: 'var(--map-you-fill)', cwf: 'var(--map-cwf-fill)',
    ext: 'var(--map-external-fill)', warn: 'var(--map-warning-fill)',
  }
  const NS = 'http://www.w3.org/2000/svg'
  const el = (t, a, txt) => {
    const e = document.createElementNS(NS, t)
    for (const k in a) e.setAttribute(k, a[k])
    if (txt != null) e.textContent = String(txt)
    s.appendChild(e)
    return e
  }
  s.innerHTML = '<defs>'
    + '<marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0L10,5L0,10z" fill="var(--map-muted)"/></marker>'
    + '<marker id="g" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0L10,5L0,10z" fill="var(--map-cwf)"/></marker>'
    + '</defs>'

  const T = (x, y, txt, fill = 'var(--map-muted)', size = 11, extra = {}) => el('text', { x, y, fill, 'font-size': size, ...extra }, txt)
  const major = (x, y, w, h, label) => {
    el('rect', { x, y, width: w, height: h, style: 'rx:var(--map-radius-section)', fill: 'var(--map-major)', stroke: 'var(--map-major-stroke)', 'stroke-width': 2 })
    T(x + w - 14, y + 21, label, 'var(--map-muted)', 12, { 'font-weight': 700, 'text-anchor': 'end', 'letter-spacing': '1.5' })
  }
  const minor = (x, y, w, h, label) => {
    el('rect', { x, y, width: w, height: h, style: 'rx:var(--map-radius-panel)', fill: 'var(--map-minor)', stroke: 'var(--map-minor-stroke)', 'stroke-dasharray': '5 4' })
    T(x + 12, y + 16, label, 'var(--map-subtle)', 10, { 'letter-spacing': '1' })
  }
  const box = (x, y, w, h, title, who, lines = [], head) => {
    const c = C[who]
    el('rect', { x, y, width: w, height: h, style: 'rx:var(--map-radius-node)', fill: FILL[who], stroke: c, 'stroke-width': 1.5 })
    T(x + 10, y + 19, title, who === 'you' ? 'var(--map-you-text)' : 'var(--map-strong)', 11.5, { 'font-weight': 700, 'letter-spacing': '0.8' })
    let y0 = y + 36
    if (head) {
      T(x + 10, y0, head[0], C[head[0]] || c, 10.5, { 'font-weight': 700 })
      if (head[1]) T(x + 10 + head[0].length * 6.8 + 8, y0, head[1], 'var(--map-muted)', 10.5)
      y0 += 17
    }
    lines.forEach((l, i) => T(x + 10, y0 + i * 14, l, l.startsWith('·') ? 'var(--map-dim)' : 'var(--map-text)', 10.5))
  }
  const arrow = (pts, label, lx, ly) => {
    el('polyline', { points: pts, fill: 'none', stroke: C.line, 'stroke-width': 1.5, 'marker-end': 'url(#a)' })
    if (label) T(lx, ly, label, 'var(--map-external)', 10, { 'font-style': 'italic' })
  }
  const spoke = (pts, label, lx, ly) => {
    el('polyline', { points: pts, fill: 'none', stroke: C.cwf, 'stroke-width': 1.3, 'stroke-dasharray': '4 3', opacity: 0.85, 'marker-end': 'url(#g)' })
    if (label) T(lx, ly, label, 'var(--map-cwf)', 10, { 'font-style': 'italic' })
  }

  // Effective harness/model resolution matching CWF v2 + operator repo defaults.
  const phaseHarness = { ...(defaults?.harness ?? {}), ...(repoDefault?.phase_harness ?? {}) }
  const buildHarness = phaseHarness.build ?? 'codex'
  const verifyOverride = repoDefault?.phase_harness?.verify
  const verifyHarness = verifyOverride ?? (buildHarness === 'codex' ? 'claude' : 'codex')
  const reviewHarness = phaseHarness.review ?? 'claude'
  const codexModel = defaults?.codex_home_model ?? 'gpt-6.2-sol'
  const verifyModel = defaults?.verify_model ?? 'gpt-6.1-terra'
  const modelFor = (phase, harness) => {
    if (harness === 'claude') return defaults?.claude_models?.[phase] ?? (phase === 'build' ? 'opus' : 'sonnet')
    if (harness === 'hermes') return defaults?.hermes_model ?? 'gpt-6.2-sol'
    return phase === 'verify' ? verifyModel : codexModel
  }

  // Live health summaries.
  const daemons = health?.daemons ? Object.values(health.daemons) : []
  const daemonsOk = daemons.filter((d) => d.ok).length
  const currentSha = shortSha(health?.current_sha)
  const lkgSha = shortSha(health?.lkg_sha)
  const supTick = health?.supervisor?.last_tick_ms != null ? `${health.supervisor.last_tick_ms}ms` : null
  const activeCount = health?.supervisor?.active_count
  const inboxLine = health?.inbox
    ? `Inbox: ${health.inbox.total} (${health.inbox.stuck} stuck · ${health.inbox.review} review · ${health.inbox.decide} decide) · Telegram`
    : 'Inbox (Stuck · Review · Decide) · Telegram · auto-resume'

  // ── TOP: YOU, INBOX & ALERTS, LEGEND
  el('rect', { x: 20, y: 22, width: 100, height: 40, style: 'rx:var(--map-radius-pill)', fill: FILL.you, stroke: C.you, 'stroke-width': 1.5 })
  T(70, 47, 'YOU', 'var(--map-you-text)', 13, { 'font-weight': 700, 'text-anchor': 'middle' })
  box(156, 14, 464, 56, 'INBOX & ALERTS', 'cwf', [inboxLine])
  arrow('156,42 120,42')

  const legend = [['you', 'you act'], ['cwf', 'cwf runs'], ['warn', 'gear 2 / wall'], ['ext', 'external']]
  legend.forEach(([k, l], i) => {
    const lx = 660 + i * 130
    el('rect', { x: lx, y: 22, width: 13, height: 13, style: 'rx:var(--map-radius-legend)', fill: FILL[k], stroke: C[k], 'stroke-width': 1.5 })
    T(lx + 19, 33, l, 'var(--map-external)', 11)
  })
  el('line', { x1: 660, y1: 54, x2: 690, y2: 54, stroke: C.line, 'stroke-width': 1.5 })
  T(698, 58, 'task flow', 'var(--map-external)', 10.5)
  el('line', { x1: 790, y1: 54, x2: 820, y2: 54, stroke: C.cwf, 'stroke-dasharray': '4 3', 'stroke-width': 1.3 })
  T(828, 58, 'control / deploy', 'var(--map-external)', 10.5)

  // ── SECTION 1: CWF v2 TWO-GEAR ENGINE
  major(20, 88, 1160, 404, 'CWF v2 · TWO-GEAR ENGINE')

  // Control plane row
  box(40, 118, 300, 76, 'START', 'you', ['Dispatch / cwf init --start', 'active · ready · paused · terminal'])
  arrow('70,62 70,118')
  arrow('340,156 380,156', 'task', 346, 149)

  el('rect', { x: 380, y: 118, width: 365, height: 76, style: 'rx:var(--map-radius-panel)', fill: 'var(--map-supervisor)', stroke: C.cwf, 'stroke-width': 2 })
  T(392, 138, 'SUPERVISOR', 'var(--map-strong)', 13, { 'font-weight': 700, 'letter-spacing': '1.4' })
  T(508, 138, supTick ? `cwf watch · ${supTick} · ${activeCount ?? 0} active` : 'cwf watch · thin 4-state kernel', 'var(--map-cwf)', 10.5)
  T(392, 158, 'drives Gear 1 · universal GitHub PR truth', 'var(--map-text)', 10.5)
  T(392, 174, 'routes anomalies & exceptions → Gear 2 SRE', 'var(--map-text)', 10.5)

  spoke('470,118 470,70', 'needs you', 478, 102)
  spoke('562,194 562,214')
  spoke('745,156 795,156')

  box(795, 118, 365, 76, currentSha ? `LAYER 0 KERNEL · ${currentSha}` : 'LAYER 0 KERNEL', 'cwf', [
    'cwf-kernel · releases/<sha> (current + lkg)',
    daemons.length ? `${daemonsOk}/${daemons.length} daemons ok · 180s canary rollback` : '180s canary · auto-rollback + quarantine',
  ])

  // Gear 1: Happy Path
  minor(40, 214, 1120, 144, 'GEAR 1 · HAPPY PATH   (zero director calls · fresh tmux session per step)')
  const G1Y = 238, G1H = 86
  box(58, G1Y, 230, G1H, 'BUILD', 'cwf', ['implement + run checks', 'commit & push PR branch'], [buildHarness, modelFor('build', buildHarness)])
  box(328, G1Y, 235, G1H, 'VERIFY', 'cwf', ['fresh read-only worktree', 'gui-lock · PASS / NEEDS_WORK'], [verifyHarness, verifyOverride ? modelFor('verify', verifyHarness) : '≠ build'])
  box(603, G1Y, 255, G1H, 'REVIEW + OUTER GATE', 'cwf', ['CI + Cubic/Codex/Agent/KW', 'review package · hard gate'], [reviewHarness, modelFor('review', reviewHarness)])
  box(898, G1Y, 244, G1H, 'HUMAN MERGE', 'you', ['only humans merge product PRs', 'merged → terminal + reclaim'], ['you', 'Inbox / GitHub'])
  arrow('288,281 328,281')
  arrow('563,281 603,281')
  arrow('858,281 898,281')
  ;[445, 730, 1020].forEach((x) => el('line', { x1: x, y1: G1Y + G1H, x2: x, y2: 344, stroke: C.line, 'stroke-width': 1.4 }))
  arrow('1020,344 173,344 173,324', 'NEEDS_WORK or feedback → BUILD', 200, 340)

  // Gear 2: Frontier SRE & Live Self-Surgery
  minor(40, 372, 1120, 106, 'GEAR 2 · FRONTIER SRE & LIVE SELF-SURGERY   (anomaly · kernel exception · 2nd bounce)')
  const G2Y = 394, G2H = 72
  box(58, G2Y, 270, G2H, 'FRONTIER SRE', 'warn', ['fixes host / codex-home / harness', 'or commits SELF_FIX + runbook'], ['claude', 'opus · 45 turns'])
  box(368, G2Y, 245, G2H, 'SRE GATE', 'cwf', ['diff wall + full unittest', 'Ponytail review → auto-merge', 'clauffice only (≤ 3 / 24h)'])
  box(653, G2Y, 235, G2H, 'SRE DEPLOY', 'cwf', ['cwf-kernel deploy --once', 'canary promotes → auto-resume', 'fail → LKG rollback + retry'])
  box(920, G2Y, 222, G2H, '3 HARD WALLS', 'warn', ['1. Never merge product PRs', '2. Layer 0 paths protected', '3. 3 strikes · token/time caps'])
  arrow('328,430 368,430', 'fix', 338, 423)
  arrow('613,430 653,430', 'PR', 623, 423)

  // ── SECTION 2: SIMPLIFIED LIVE CONFIGS (3 cards)
  major(20, 508, 1160, 316, 'CONFIGS')
  const card = (x, y, w, h, label) => {
    el('rect', { x, y, width: w, height: h, style: 'rx:var(--map-radius-panel)', fill: 'var(--map-minor)', stroke: 'var(--map-minor-stroke)' })
    T(x + 14, y + 23, label, 'var(--map-heading)', 11.5, { 'font-weight': 700, 'letter-spacing': '1.3' })
    el('line', { x1: x + 14, y1: y + 32, x2: x + w - 14, y2: y + 32, stroke: 'var(--map-minor-stroke)' })
  }
  const rows = (x, y, list, kw = 104, lh = 22) => {
    list.forEach((r, i) => {
      const ry = y + i * lh
      if (typeof r === 'string') T(x, ry, r, 'var(--map-dim)', 10.5)
      else {
        T(x, ry, r[0], 'var(--map-subtle)', 11)
        T(x + kw, ry, r[1], r[2] || 'var(--map-strong)', 11.5)
      }
    })
  }

  // Card 1: Harnesses & Models
  card(40, 538, 380, 270, 'HARNESSES & MODELS')
  const phases = [
    ['STEP', 'HARNESS', 'MODEL'],
    ['build', buildHarness, modelFor('build', buildHarness)],
    ['verify', verifyHarness, verifyOverride ? modelFor('verify', verifyHarness) : `${modelFor('verify', verifyHarness)} (≠ build)`],
    ['review', reviewHarness, modelFor('review', reviewHarness)],
    ['sre', 'claude', 'opus (45 turns)'],
  ]
  phases.forEach((r, i) => {
    const ry = 590 + i * 21, h = i === 0
    T(54, ry, r[0], 'var(--map-subtle)', h ? 10.5 : 11)
    T(124, ry, r[1], h ? 'var(--map-subtle)' : (C[r[1]] || 'var(--map-strong)'), h ? 10.5 : 11.5, { 'font-weight': h ? 400 : 700 })
    T(204, ry, r[2], h ? 'var(--map-subtle)' : 'var(--map-strong)', h ? 10.5 : 11.5)
  })
  const pool = repoDefault?.codex_homes?.map(shortHome).filter(Boolean).join(' → ')
    ?? shortHome(repoDefault?.codex_home ?? defaults?.codex_home) ?? '~/.codex'
  const compact = defaults?.compaction?.window
    ? `${defaults.compaction.window / 1000}K @ ${defaults.compaction.pct ?? 85}%`
    : '200K @ 85%'
  rows(54, 710, [
    ['verify fallback', `verify ${verifyModel} (cwf)`],
    ['codex pool', pool],
    ['claude context', `${compact} · strict MCP`],
    '· cwf defaults --json · cwf repo list --json',
  ], 114, 22)

  // Card 2: Overrides & Profiles
  card(435, 538, 360, 270, 'OVERRIDES & PROFILES')
  const defaultPhaseText = repoDefault?.phase_harness
    ? Object.entries(repoDefault.phase_harness).map(([p, h]) => `${p}=${h}`).join(' · ')
    : 'stock'
  rows(449, 592, [
    ['precedence', 'init → cwf repo → stock'],
    ['engine', 'v2 (default)'],
    ['reviewer', defaults?.reviewer ?? 'none (set at init)'],
    ['dispatch init', '--reviewer cubic --start'],
    ['repo _default', defaultPhaseText],
    ['codex home', shortHome(repoDefault?.codex_home ?? defaults?.codex_home) ?? '~/.codex'],
    ['repo profiles', customRepos.length ? customRepos.join(', ').slice(0, 28) : 'none (using _default)'],
    ['per-task', 'set-harness · set-codex-home'],
    '· ~/.local/state/clauffice/workflows/repos/',
  ], 104, 23)

  // Card 3: Runtime & Health
  card(810, 538, 350, 270, 'RUNTIME & HEALTH')
  const timeouts = defaults?.phase_timeouts_min
    ? Object.entries(defaults.phase_timeouts_min).map(([p, m]) => `${p[0]}:${m}m`).join(' · ')
    : 'b:45m · v:20m · r:20m'
  const releaseLine = currentSha
    ? `${currentSha}${lkgSha && lkgSha !== currentSha ? ` (lkg ${lkgSha})` : ' (lkg match)'}`
    : 'releases/current + lkg'
  const hostLine = health?.disk
    ? `${health.disk.free_gib} GiB free · ${health.incidents?.open ?? 0} incidents`
    : 'auto-reclaim on low disk'
  rows(824, 592, [
    ['release', releaseLine],
    ['daemons', daemons.length ? `${daemonsOk}/${daemons.length} ok` : 'watch · inbox · tg · rev · retro'],
    ['supervisor', supTick ? `tick ${supTick} · ${activeCount ?? 0} active` : 'cwf watch --all'],
    ['timeouts', `${timeouts} · sre 15m`],
    ['breakers', '3 strikes · 3 fixes / 24h'],
    ['host', hostLine],
    ['retro', 'weekly → weekly-retro.txt'],
    ['dispatch', '127.0.0.1:3747 (launchd)'],
    '· cwf health --json · cwf-kernel',
  ], 92, 23)
}
