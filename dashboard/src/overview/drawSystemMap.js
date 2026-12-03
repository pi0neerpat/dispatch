// Static geometry adapted from vibe-overlay system-map-7.html.
const shortHome = (path) => typeof path === "string" ? path.replace(/^.*[\/](?=\.codex[^/]*$)/, "~/") : null

export function drawSystemMap(s, defaults) {
  // colour = who acts: blue you · green cwf · grey external
  const C={you:"var(--map-you)",cwf:"var(--map-cwf)",ext:"var(--map-external)",warn:"var(--map-warning)",line:"var(--map-line)",codex:"var(--map-codex)",claude:"var(--map-claude)",hermes:"var(--map-hermes)"};
  const FILL={you:"var(--map-you-fill)",cwf:"var(--map-cwf-fill)",ext:"var(--map-external-fill)",warn:"var(--map-warning-fill)"};
  const NS="http://www.w3.org/2000/svg";
  const el=(t,a,txt)=>{const e=document.createElementNS(NS,t);for(const k in a)e.setAttribute(k,a[k]);if(txt != null)e.textContent=String(txt);s.appendChild(e);return e};
  s.innerHTML = '<defs><marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0L10,5L0,10z" fill="var(--map-muted)"/></marker><marker id="g" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0L10,5L0,10z" fill="var(--map-cwf)"/></marker></defs>';
  const T=(x,y,txt,fill="var(--map-muted)",size=11,extra={})=>el("text",{x,y,fill,"font-size":size,...extra},txt);
  const major=(x,y,w,h,label)=>{el("rect",{x,y,width:w,height:h,style:"rx:var(--map-radius-section)",fill:"var(--map-major)",stroke:"var(--map-major-stroke)","stroke-width":2});
    T(x+w-14,y+22,label,"var(--map-muted)",13,{"font-weight":700,"text-anchor":"end","letter-spacing":"1.5"})};
  const minor=(x,y,w,h,label)=>{el("rect",{x,y,width:w,height:h,style:"rx:var(--map-radius-panel)",fill:"var(--map-minor)",stroke:"var(--map-minor-stroke)","stroke-dasharray":"5 4"});
    T(x+10,y+16,label,"var(--map-subtle)",10,{"letter-spacing":"1"})};
  const lineColor=l=>l.startsWith("☐")?C.you:l.startsWith("⚠")?C.warn:l.startsWith("·")?"var(--map-dim)":"var(--map-text)";
  // box: who = you|cwf|ext|warn ; head = harness tag or role line
  const box=(x,y,w,h,title,who,lines=[],head)=>{const c=C[who];
    el("rect",{x,y,width:w,height:h,style:"rx:var(--map-radius-node)",fill:FILL[who],stroke:c,"stroke-width":1.5});
    T(x+10,y+20,title,who==="you"?"var(--map-you-text)":"var(--map-strong)",12,{"font-weight":700,"letter-spacing":"1"});
    let y0=y+38; if(head){T(x+10,y0,head[0],C[head[0]]||c,11,{"font-weight":700});if(head[1])T(x+10+head[0].length*7+8,y0,head[1],"var(--map-muted)",11);y0+=20}
    lines.forEach((l,i)=>T(x+10,y0+i*15,l,lineColor(l),11))};
  const arrow=(pts,label,lx,ly,anchor="start")=>{el("polyline",{points:pts,fill:"none",stroke:C.line,"stroke-width":1.5,"marker-end":"url(#a)"});
    if(label)T(lx,ly,label,"var(--map-external)",10,{"font-style":"italic","text-anchor":anchor})};
  const spoke=(pts,label,lx,ly)=>{el("polyline",{points:pts,fill:"none",stroke:C.cwf,"stroke-width":1.3,"stroke-dasharray":"4 3",opacity:.8,"marker-end":"url(#g)"});
    if(label)T(lx,ly,label,"var(--map-cwf)",10,{"font-style":"italic",opacity:.85})};

  // ── TOP: you, alerts, legend
  el("rect",{x:40,y:36,width:110,height:40,style:"rx:var(--map-radius-pill)",fill:FILL.you,stroke:C.you,"stroke-width":1.5});
  T(95,61,"YOU","var(--map-you-text)",13,{"font-weight":700,"text-anchor":"middle"});
  major(200,14,600,90,"ALERTS");
  box(215,32,190,58,"Telegram","cwf",["→ your phone · sends demos"]);
  box(430,32,240,58,"Inbox","cwf",["lanes: review · stuck · decide"]);
  arrow("430,61 405,61"); arrow("215,56 150,56");
  [["you","you act"],["cwf","cwf runs it"],["ext","external service"]].forEach(([k,l],i)=>{
    el("rect",{x:1020+i*120,y:44,width:14,height:14,style:"rx:var(--map-radius-legend)",fill:FILL[k],stroke:C[k],"stroke-width":1.5});T(1040+i*120,56,l,"var(--map-external)",11)});
  el("line",{x1:1020,y1:80,x2:1050,y2:80,stroke:C.cwf,"stroke-dasharray":"4 3"});T(1058,84,"supervisor control","var(--map-external)",11);
  el("line",{x1:1200,y1:80,x2:1230,y2:80,stroke:C.line,"stroke-width":1.5});T(1238,84,"task flow","var(--map-external)",11);

  // ── TASK PIPELINE
  major(20,120,1360,510,"TASK PIPELINE");
  box(40,148,300,114,"SETUP","you",["git clone <remote> <repo>-<slug>","git switch -c <feature> origin/main","write spec → cwf init --reviewer …","· improvement tasks: runner clones"],["you","+ manager session"]);
  arrow("95,76 95,148");
  // supervisor hub
  el("rect",{x:420,y:148,width:440,height:84,style:"rx:var(--map-radius-section)",fill:"var(--map-supervisor)",stroke:C.cwf,"stroke-width":2.5});
  T(438,176,"SUPERVISOR","var(--map-strong)",16,{"font-weight":700,"letter-spacing":"2"});
  T(580,176,"cwf watch · scan every 30s","var(--map-cwf)",11);
  T(438,198,"starts eligible phases · ingests handoffs","var(--map-text)",11);
  T(438,215,"restarts idle/stalled · escalates · follows merges","var(--map-text)",11);
  arrow("340,190 420,190","task",360,183);
  spoke("640,232 640,268","starts · polls · restarts",648,256);
  spoke("560,148 560,90","needs you",568,128);
  box(930,148,200,70,"Tool-fix","cwf",["repairs cwf on tool failure","own clone · agent review"]);
  box(1150,148,210,70,"Usage limits","cwf",["codex: re-arm after reset","hermes: hold until reset"]);
  spoke("860,183 930,183");

  // phase sessions
  minor(40,268,1320,222,"PHASE SESSIONS  (one tmux cwf-<task> each · fresh session per phase · no approval prompts)");
  const PY=292,PH=170;
  box(60,PY,200,PH,"BUILD","cwf",["implement + checks","commit locally","no push"],[defaults?.harness?.build ?? "codex"]);
  box(310,PY,200,PH,"VERIFY","cwf",["preflight uitest doctor","  fail → hold, retry 5m","test real user path","push verified commit","opens / updates PR","cwf reconcile"],[defaults?.harness?.verify ?? "codex"]);
  box(560,PY,200,PH,"REVIEW SESSION","cwf",["reads reviewer verdicts","builds review package","  evidence · CI · approval","not a reviewer itself"],[defaults?.harness?.review ?? "claude"]);
  box(830,PY,200,PH,"PRODUCT REVIEW","you",["wait state","inbox: PR · package · demo","you merge on GitHub","policy: only humans merge","feedback → build"],["you"]);
  box(1110,PY,200,PH,"CLEANUP","cwf",["starts when merge seen","one at a time","report + docs PR","deletes the clone"],[defaults?.harness?.cleanup ?? "claude"]);
  arrow("260,370 310,370","handoff",262,362);
  arrow("510,370 560,370","PR",524,362);
  arrow("760,370 830,370","package",768,362);
  arrow("1030,370 1110,370","merged",1044,362);
  // hand-backs: no fix phase
  [410,660,930].forEach(x=>el("line",{x1:x,y1:PY+PH,x2:x,y2:478,stroke:C.line,"stroke-width":1.5}));
  arrow("930,478 160,478 160,462","changes → build (no fix phase)",180,474);

  // technical reviewers (external)
  minor(310,508,720,108,"TECHNICAL REVIEWERS");
  box(322,530,160,40,"Cubic","ext");
  box(494,530,160,40,"Codex bot","ext");
  box(666,530,170,40,"Agent (opt-in)","ext");
  box(848,530,170,40,"Knightwatch","ext");
  T(322,592,"set per task at cwf init (no default) · any blocking → not approved · all approve → approved","var(--map-text)",11);
  T(322,608,"3 blocking rounds → task blocked · agent = local codex dispatcher (tmux cwf-agent-review)","var(--map-subtle)",10);
  arrow("470,478 470,530","PR",476,500);
  arrow("700,530 700,478","verdicts",706,500);

  // ── SELF-IMPROVEMENT
  major(20,648,1360,170,"SELF-IMPROVEMENT");
  box(40,690,210,100,"Inputs","cwf",["cleanup reports","step-in evidence","(from CLEANUP)"]);
  box(290,690,270,100,"Improvement runner","cwf",["weekday 23:00 PT (launchd)","ranks · picks ≤ 1 candidate","clones own checkout + spec","→ ordinary cwf task"]);
  box(600,690,300,100,"Merge (exception)","warn",["⚠ in-scope cwf fixes: runner","  self-merges after exact-head gate","others need your approval + merge"]);
  box(940,690,200,100,"Auto-deploy","cwf",["watches GitHub main","~ every 15m","re-execs supervisor"]);
  box(1170,690,190,100,"Deploy clone","cwf",["~/.local/share/","  clauffice/cwf = LIVE","dev ~/Projects/clauffice","  is not live"]);
  arrow("250,740 290,740"); arrow("560,740 600,740"); arrow("900,740 940,740"); arrow("1140,740 1170,740");

  // ── CONFIG: text without a defaults API field describes policy or local setup (static).
  const LH=21;
  const card=(x,y,w,h,label)=>{el("rect",{x,y,width:w,height:h,style:"rx:var(--map-radius-panel)",fill:"var(--map-minor)",stroke:"var(--map-minor-stroke)"});
    T(x+14,y+24,label,"var(--map-heading)",12,{"font-weight":700,"letter-spacing":"1.5"});
    el("line",{x1:x+14,y1:y+33,x2:x+w-14,y2:y+33,stroke:"var(--map-minor-stroke)"})};
  const cfg=(x,y,w,h,label,rows,kw=110)=>{card(x,y,w,h,label);
    rows.forEach((r,i)=>{const ry=y+56+i*LH;
      if(typeof r==="string")T(x+14,ry,r,lineColor(r),r.startsWith("·")?11:13);
      else{T(x+14,ry,r[0],"var(--map-subtle)",12);T(x+14+kw,ry,r[1],"var(--map-strong)",13)}})};
  major(20,838,1360,650,"CONFIG");
  // phase config: stock vs override vs running, kept separate
  card(40,868,620,290,"PHASE CONFIG  · stock defaults");
  [["","HARNESS","MODEL","IF SWITCHED"],["build","codex","codex home*","claude opus"],["verify","codex","gpt-6.1-terra","claude sonnet"],
   ["review","claude","sonnet","codex home*"],["cleanup","claude","sonnet","codex home*"]].forEach((r,i)=>{
    const ry=924+i*LH,h=i===0;
    if (!h && defaults) {
      const phase = r[0];
      r[1] = defaults.harness?.[phase] ?? r[1];
      const models = { codex: phase === 'verify' ? defaults.verify_model : defaults.codex_home_model,
        claude: defaults.claude_models?.[phase], hermes: defaults.hermes_model };
      r[2] = models[r[1]] ?? r[2];
      r[3] = r[1] === 'claude' ? (models.codex ?? r[3]) : models.claude ? `claude ${models.claude}` : r[3];
    }
    T(54,ry,r[0],"var(--map-subtle)",12);
    T(144,ry,r[1],h?"var(--map-subtle)":C[r[1]],h?11:13,{"font-weight":h?400:700});
    T(234,ry,r[2],"var(--map-strong)",h?11:13,h?{fill:"var(--map-subtle)"}:{});
    T(404,ry,r[3],h?"var(--map-subtle)":"var(--map-external)",h?11:12)});
  [defaults ? `* codex home: ${defaults.codex_home_model ?? "unknown"} (${shortHome(defaults.codex_home) ?? "unknown"})` : "* codex home model, today gpt-6.2-sol (~/.codex)","override: launch flag → phase_harness → harness → stock",
   "  (cleanup ignores task-wide harness)","phase_models applies separately (opus needs claude)",
   "running value: cwf status --json","☐ TODO default harness → hermes  · sessions.py:20"]
   .forEach((l,i)=>T(54,1034+i*LH,l,lineColor(l),12));
  cfg(675,868,330,290,"REVIEWERS",[
   ["set at","cwf init --reviewer"],["default",defaults?.reviewer ?? "none"],["options","cubic · codex bot"],["","agent · knightwatch"],
   ["agent","opt-in, not failover"],["approve","all must approve"],["block","any blocking verdict"],["refresh","60s (300s if unknown)"],
   ["cubic","nudge after 15m"],"· review.py · cubic.py"],100);
  cfg(1020,868,340,290,"PER-TASK OVERRIDES",[
   ["reviewers","cubic | agent | …"],["harness","all phases (≠ cleanup)"],["phase_harness","e.g. review → codex"],["phase_models","e.g. review → opus"],
   ["codex_home","e.g. ~/.codex-bravo"],["preflight","command + phases"],["auto_advance","false = pause"],["poll_seconds","per task (min wins)"],
   "· watcher-config.json"],130);
  cfg(40,1172,440,300,"CLAUDE HARNESS · OWNED BY CWF",[
   ["model",defaults?.claude_models ? ["build", "verify", "review", "cleanup"].map((p) => defaults.claude_models[p]).filter(Boolean).join(" · ") : "build opus · others sonnet"],["effort","medium + always thinking"],["subagents","sonnet"],["context",defaults?.compaction?.window ? `${defaults.compaction.window / 1000}K` : "200K (1M off)"],
   ["compacts",defaults?.compaction?.pct ? `${defaults.compaction.pct}% of context` : "~153K (derived)"],["MCP","none (--strict-mcp-config)"],["settings","phase-settings + repo .claude"],
   ["hooks","start · prompt · no-coauthor"],["skills","cwf:coding-task (plugin-dir)"],["git","configured author"],
   "⚠ ~/.claude: login, transcripts, cc-plugin-*","· adapters/claude/ · phasecfg.py:100"],110);
  cfg(495,1172,450,300,"CODEX HARNESS · NOT OWNED",[
   ["model",defaults?.codex_home_model ?? "codex home model · medium"],["",defaults?.verify_model ? `verify ${defaults.verify_model} (cwf)` : "verify gpt-6.1-terra (cwf)"],["context","200K · compact 153K (~/.codex)"],
   "⚠ MCP: ethanol-fuel, agentsview","⚠ AGENTS.md → ~/.codex/AGENTS.md","⚠ skills: ~/.agents + ~/.claude/skills",
   "⚠ plugins: superpowers, ponytail","⚠ subagents: gpt-6-luna","⚠ ~/.codex-bravo = symlinks to ~/.codex",
   ["hooks","cwf start · prompt + ponytail"],"☐ TODO remove MCP servers from codex","· sessions.py:273 · ~/.codex/config.toml"],100);
  cfg(960,1172,400,300,"RUNTIME",[
   ["launchd","watch · improvements"],["","inbox · telegram"],["scan","30s (lowest task poll)"],
   ["inactivity",defaults?.phase_timeouts_min ? Object.entries(defaults.phase_timeouts_min).map(([p, m]) => `${p} ${m}m`).join(" · ") : "build 45m · verify/review 20m"],["codex idle","10m at prompt → restart"],["no handoff","20m → recover"],
   ["recovery","max 2 per state + head"],["errors","3 in a row → blocked"],["hermes","plugin → dev checkout ⚠"],
   "· knightwatch.py DEFAULTS · supervisor.py"],110);
}
