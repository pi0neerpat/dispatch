import P5 from 'p5'
import { drawStatus } from './statusGlyph.js'
import { phases } from './taskState.js'

const palette = {
  bg: '--overseer-review-bg', panel: '--overseer-review-panel', line: '--overseer-review-line',
  text: '--fg', muted: '--overseer-review-muted', hover: '--overseer-review-hover',
  focus: '--overseer-review-focus', accent: '--accent', accentInk: '--accent-ink', danger: '--danger',
  accentSoft: '--accent-soft', warning: '--warning', warningSoft: '--warning-soft',
  build: '--overseer-phase-build', fix: '--overseer-phase-fix', verify: '--overseer-phase-verify',
  review: '--overseer-phase-review', audit: '--overseer-phase-audit', sre: '--overseer-phase-sre',
  cleanup: '--overseer-phase-cleanup',
}
const phaseColors = {
  build: 'build', implementing: 'build', fixing: 'fix', review_fix: 'fix', verify: 'verify', verifying: 'verify',
  review: 'review', technical_review: 'review', design_audit: 'audit', sre: 'sre', sre_gate: 'sre',
  sre_deploy: 'sre', cleanup: 'cleanup',
}
const marks = ['Building', 'Verifying', 'Reviewing', 'Complete']
const money = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' })
const number = new Intl.NumberFormat()
const date = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

export function mountTaskDetail(host, getModel) {
  let observer
  let regions = []
  let pointer
  let listening
  let pendingFocus
  const scroller = host.closest('.overseer-detail')

  const sketch = new P5((p) => {
    let colors
    let model

    function text(value, x, y, size = 13, color = colors.text, weight = p.NORMAL, width = Infinity) {
      p.noStroke()
      p.fill(color)
      p.textSize(size)
      p.textStyle(weight)
      const label = String(value ?? '')
      let trimmed = label
      while (trimmed && p.textWidth(trimmed + (trimmed === label ? '' : '…')) > width) trimmed = trimmed.slice(0, -1)
      p.text(trimmed + (trimmed === label ? '' : '…'), x, y)
    }

    function wrap(value, width, size, weight = p.NORMAL) {
      p.textSize(size)
      p.textStyle(weight)
      const result = []
      for (const paragraph of String(value).split('\n')) {
        let line = ''
        for (const word of paragraph.split(/\s+/)) {
          if (line && p.textWidth(`${line} ${word}`) > width) {
            result.push(line)
            line = ''
          }
          line = line ? `${line} ${word}` : word
          while (line.length > 1 && p.textWidth(line) > width) {
            let split = line.length - 1
            while (split > 1 && p.textWidth(line.slice(0, split)) > width) split--
            result.push(line.slice(0, split))
            line = line.slice(split)
          }
        }
        result.push(line)
      }
      return result
    }

    function box(x, y, w, h, fill = colors.panel, stroke = colors.line, radius = 5) {
      if (fill) p.fill(fill)
      else p.noFill()
      if (stroke) p.stroke(stroke)
      else p.noStroke()
      p.strokeWeight(1)
      p.rect(x, y, w, h, radius)
    }

    const contains = ({ x, y, w, h }) => pointer && pointer.x >= x && pointer.x <= x + w && pointer.y >= y && pointer.y <= y + h
    const outline = ({ x, y, w, h }) => box(x - 2, y - 2, w + 4, h + 4, null, colors.focus)
    function region(item, x, y, w, h) {
      const target = { ...item, x, y, w, h }
      regions.push(target)
      return target
    }

    function button(item, x, y, w, h = 32, primary = false) {
      const target = region({ ...item, click: !item.disabled }, x, y, w, h)
      const color = primary && !item.disabled ? colors.warning : contains(target) && !item.disabled ? colors.hover : colors.panel
      box(x, y, w, h, color, primary ? colors.warning : colors.line)
      text(item.label, x + 9, y + h / 2, 13,
        item.disabled ? colors.muted : primary ? colors.accentInk : colors.text, p.NORMAL, w - 18)
      if (model.focused.current === item.id) outline(target)
    }

    function chart(x, y, w, h) {
      box(x, y, w, h)
      text('Cumulative cost', x + 12, y + 15, 13)
      text(model.usageLabel, x + 12, y + 34, 11, colors.muted, p.NORMAL, w - 24)
      const { series } = model
      if (!series.length) return
      const first = Date.parse(series[0].timestamp)
      const span = Math.max(1, Date.parse(series.at(-1).timestamp) - first)
      const max = series.reduce((highest, point) => Math.max(highest, point.costUsd), .01)
      const average = series.reduce((sum, point) => sum + point.costUsd, 0) / series.length
      const left = x + 55
      const right = x + w - 13
      const top = y + 51
      const bottom = y + h - 14
      const levelY = (value) => bottom - (bottom - top) * value / max
      for (const level of [0, max / 2, max]) {
        box(left, levelY(level), right - left, 1, colors.line, null, 0)
        text(money.format(level), x + 10, levelY(level), 10, colors.muted, p.NORMAL, 43)
      }
      p.stroke(colors.muted)
      p.drawingContext.setLineDash([4, 4])
      p.line(left, levelY(average), right, levelY(average))
      p.drawingContext.setLineDash([])
      const pointX = (point) => series.length === 1 ? right : left + (right - left) * (Date.parse(point.timestamp) - first) / span
      const chartRegion = { x: left, y: top - 6, w: right - left, h: bottom - top + 12 }
      let active
      let previousY = bottom
      let previousX = left
      const sessions = model.timeline.filter(({ startAt }) => startAt).map(({ phase, startAt }) => ({
        color: colors[phaseColors[phase]] || colors.accent, start: Date.parse(startAt),
      }))
      let phase = -1
      p.strokeWeight(1.5)
      for (const point of series) {
        const px = pointX(point)
        const py = levelY(point.costUsd)
        const at = Date.parse(point.timestamp)
        while (phase + 1 < sessions.length && sessions[phase + 1].start <= at) phase++
        p.stroke(sessions[phase]?.color || colors.accent)
        p.line(previousX, previousY, px, py)
        previousX = px
        previousY = py
        if (contains(chartRegion) && (!active || Math.abs(px - pointer.x) <= Math.abs(pointX(active) - pointer.x))) active = point
      }
      const marker = active || series.at(-1)
      p.noStroke()
      p.fill(colors.accent)
      p.circle(pointX(marker), levelY(marker.costUsd), active ? 7 : 5)
      if (active) region({ tip: `${date.format(Date.parse(active.timestamp))} · ${money.format(active.costUsd)} · ${number.format(active.tokens)} tokens` },
        chartRegion.x, chartRegion.y, chartRegion.w, chartRegion.h)
    }

    function timeline(x, y, w) {
      box(x, y, w, 98)
      text('Workflow phases', x + 12, y + 15, 13)
      const slot = (w - 20) / phases.length
      phases.forEach((phase, index) => {
        const px = x + 10 + slot * index
        const color = index === model.phase ? colors.accent : colors.muted
        drawStatus(p, marks[index], px + 11, y + 41, 12, false, color)
        text(phase, px + 21, y + 41, 11, color, p.NORMAL, slot - 22)
      })
      if (!model.timeline.length) return
      const total = model.wallSeconds || Math.max(1, ...model.timeline.map(({ end, start }) => end ?? start ?? 0))
      const scale = (seconds) => x + 12 + (w - 24) * Math.max(0, Math.min(1, seconds / total))
      box(x + 12, y + 60, w - 24, 22, colors.bg, null, 2)
      model.timeline.forEach(({ phase, start, end, active, seconds }, index) => {
        if (!Number.isFinite(start)) return
        const startX = scale(start)
        const width = Math.max(2, scale(end ?? (active ? total : start)) - startX)
        const offset = 61 + (index % 3) * 7
        const tip = `${String(phase).replaceAll('_', ' ')} · ${active ? 'Active' : `${Math.round(seconds ?? 0)}s`}`
        region({ tip }, startX, y + offset, width, 6)
        box(startX, y + offset, width, 6, colors[phaseColors[phase]] || colors.muted, null, 1)
      })
    }

    function rows(items, x, y, w, height, draw = true) {
      let cursor = x
      for (const item of items) {
        p.textSize(13)
        p.textStyle(p.NORMAL)
        const width = Math.min(w, Math.max(72, p.textWidth(item.label) + 24))
        if (cursor > x && cursor + width > x + w) { cursor = x; y += height + 6 }
        if (draw) button(item, cursor, y, width, height, item.primary)
        cursor += width + 6
      }
      return items.length ? y + height : y
    }

    function response(x, y, w, draw) {
      if (!model.request && !model.clear && !model.notice) return y
      if (!model.request) {
        const height = model.clear ? 130 : 44
        if (draw) {
          box(x, y, w, height, model.clear ? colors.accentSoft : colors.panel, model.clear ? colors.accent : colors.line)
          if (model.clear) drawStatus(p, 'No pending request', x + w / 2, y + 61, 80, false, colors.accent)
          if (model.notice) text(model.notice, x + 12, y + height - 17, 12)
        }
        return y + height
      }
      const { title, text: context, actions, inputLabel } = model.request
      const px = x + 14
      const inner = w - 28
      const titleLines = wrap(title, inner, 23, p.BOLD)
      const contextLines = context ? wrap(context, inner, 13) : []
      let end = y + 15 + titleLines.length * 28 + contextLines.length * 18
      const choices = actions.filter((item) => item.choice !== undefined)
      const replies = actions.filter((item) => item.choice === undefined)
      end = rows(choices, px, end, inner, 36, draw)
      if (inputLabel) {
        end += 10
        if (draw) {
          text(inputLabel, px, end + 8, 12)
          const field = region({ id: 'reply-input' }, px, end + 18, inner, 52)
          box(field.x, field.y, field.w, field.h, colors.bg)
          if (model.focused.current === field.id) outline(field)
          model.positionInput(field)
        }
        end += 78
      }
      end = rows(replies.map((item) => ({ ...item, primary: item.id !== 'nudge' })), px, end, inner, 36, draw)
      if (model.notice) {
        end += 18
        if (draw) text(model.notice, px, end - 3, 12, colors.text, p.NORMAL, inner)
      }
      if (draw) {
        titleLines.forEach((line, index) => text(line, px, y + 26 + index * 28, 23, colors.warning, p.BOLD, inner))
        contextLines.forEach((line, index) => text(line, px, y + 17 + 28 * titleLines.length + 18 * index, 13, colors.text))
      }
      return end + 12
    }

    function layout(draw) {
      const width = Math.min(860, p.width - 22)
      const x = Math.round((p.width - width) / 2)
      let y = 12
      const narrow = width < 550
      const titleSize = narrow ? 16 : 20
      const titleLines = wrap(model.title, width - 52, titleSize, p.BOLD)
      const header = Math.max(54, 27 + titleLines.length * 23)
      if (draw) {
        button({ id: 'close', label: '‹', tip: 'Return to workflow overview' }, x, y, 34, 32)
        titleLines.forEach((line, index) => text(line, x + 46, y + 11 + index * 23, titleSize, colors.text, p.BOLD))
        text(model.repo, x + 46, y + 12 + titleLines.length * 23, 12, colors.muted, p.NORMAL, width - 46)
      }
      y += header
      if (draw) {
        const statusColor = { working: colors.accent, attention: colors.warning, sre: colors.warning, inspecting: colors.audit }[model.ink] || colors.muted
        drawStatus(p, model.expandedStatus, x + 10, y + 14, 16, false, statusColor)
        text(model.status, x + 25, y + 14, 13, colors.muted)
      }
      y += 32
      y = rows([...model.signals.map((item) => ({ ...item, label: item.active ? `${item.label} ●` : item.label })), ...model.links],
        x, y, width, 28, draw) + 8
      if (draw) timeline(x, y, width)
      y += 106
      const chartWidth = narrow ? width : Math.round(width * .56)
      if (draw) chart(x, y, chartWidth, 136)
      const mx = narrow ? x : x + chartWidth + 8
      const my = narrow ? y + 144 : y
      const mw = narrow ? width : width - chartWidth - 8
      if (draw) {
        box(mx, my, mw, narrow ? 94 : 136)
        const scale = Math.max(1, ...model.metrics.map(({ seconds }) => seconds ?? 0))
        model.metrics.forEach((metric, index) => {
          const yy = my + 9 + index * (narrow ? 41 : 54)
          const target = region({ ...metric, click: true }, mx + 8, yy, mw - 16, 38)
          if (contains(target)) box(target.x, target.y, target.w, target.h, colors.hover, null)
          text(metric.label, mx + 15, yy + 10, 12, colors.muted)
          text(metric.value, mx + mw - 78, yy + 10, 12, colors.text, p.NORMAL, 62)
          box(mx + 15, yy + 24, mw - 30, 4, colors.line, null, 2)
          if (metric.seconds > 0) box(mx + 15, yy + 24, (mw - 30) * metric.seconds / scale, 4, colors.muted, null, 2)
          if (model.focused.current === metric.id) outline(target)
        })
      }
      y = my + (narrow ? 102 : 144)
      y = rows(model.history.map(({ id, label, rows: entries }) => ({
        id, label: `${model.openHistory === id ? '▾' : '▸'} ${label}${entries.length ? ` · ${entries.length}` : ''}`,
      })), x, y, width, 28, draw) + 10
      const entries = model.history.find(({ id }) => id === model.openHistory)?.rows
      if (entries) {
        for (const entry of entries.length ? entries : [{ label: 'None recorded' }]) {
          const lines = entry.text ? wrap(entry.text, width - 26, 13) : []
          if (draw) {
            box(x, y, width, 29 + lines.length * 17)
            text([entry.label, entry.date].filter(Boolean).join(' · '), x + 12, y + 14, 11, colors.muted)
            lines.forEach((line, index) => text(line, x + 12, y + 30 + index * 17, 13))
          }
          y += 33 + lines.length * 17
        }
        y += 5
      }
      if (model.request || model.clear || model.notice) {
        const height = response(x, y, width, false) - y
        y = Math.max(y, scroller.clientHeight - height - 12)
        if (draw && model.request) box(x, y, width, height, colors.warningSoft, colors.warning, 7)
        y = response(x, y, width, draw)
      }
      return y + 12
    }

    function move(event) {
      const rect = p.canvas.getBoundingClientRect()
      pointer = { x: event.clientX - rect.left, y: event.clientY - rect.top }
      p.redraw()
    }
    function leave() { pointer = null; p.redraw() }
    function click(event) {
      move(event)
      const target = regions.findLast((item) => item.click && contains(item))
      if (target) getModel().perform(target.id)
    }
    function resize() { p.redraw() }
    p.setup = () => {
      p.createCanvas(Math.max(1, host.clientWidth), 1)
      p.noLoop()
      p.canvas.setAttribute('aria-hidden', 'true')
      observer = new ResizeObserver(resize)
      observer.observe(scroller)
      p.canvas.addEventListener('pointermove', move)
      p.canvas.addEventListener('pointerleave', leave)
      p.canvas.addEventListener('click', click)
      window.addEventListener('resize', resize)
      document.fonts?.ready.then(() => { if (listening) resize() })
      listening = () => window.removeEventListener('resize', resize)
    }
    p.draw = () => {
      model = getModel()
      const style = getComputedStyle(host)
      colors = Object.fromEntries(Object.entries(palette).map(([key, variable]) => [key, style.getPropertyValue(variable).trim()]))
      const width = Math.max(80, host.clientWidth)
      const density = window.devicePixelRatio || 1
      if (p.pixelDensity() !== density) p.pixelDensity(density)
      if (p.width !== width) p.resizeCanvas(width, p.height, true)
      // p5 quotes any font string containing spaces. CSS escapes preserve the fallback list.
      p.textFont(style.getPropertyValue('--font-sans').split(',')
        .map((font) => font.trim().replace(/^["']|["']$/g, '').replaceAll(' ', '\\000020')).join(','))
      p.textAlign(p.LEFT, p.CENTER)
      p.textStyle(p.NORMAL)
      const height = Math.ceil(layout(false))
      if (p.height !== height) p.resizeCanvas(width, height, true)
      p.background(colors.bg)
      regions = []
      layout(true)
      const hovered = regions.findLast(contains)
      const active = hovered?.tip ? hovered : regions.find(({ id }) => id && id === model.openTip)
      p.canvas.style.cursor = hovered?.click ? 'pointer' : 'default'
      if (active?.tip) {
        p.textSize(12)
        const tipWidth = Math.min(p.width - 12, p.textWidth(active.tip) + 18)
        const tipX = Math.max(6, Math.min(p.width - tipWidth - 6, active.x))
        const tipY = active.y > 36 ? active.y - 32 : active.y + active.h + 4
        box(tipX, tipY, tipWidth, 27, colors.hover, colors.focus)
        text(active.tip, tipX + 9, tipY + 13, 12, colors.text, p.NORMAL, tipWidth - 18)
      }
      if (pendingFocus) {
        const focused = regions.find(({ id }) => id === pendingFocus)
        pendingFocus = null
        if (focused && (focused.y < scroller.scrollTop || focused.y + focused.h > scroller.scrollTop + scroller.clientHeight)) {
          scroller.scrollTop = Math.max(0, focused.y - 12)
        }
      }
    }
  }, host)
  return {
    redraw: () => sketch.redraw(),
    focus: (id) => { pendingFocus = id; sketch.redraw() },
    remove: () => { observer?.disconnect(); listening?.(); listening = null; sketch.remove() },
  }
}
