import P5 from 'p5'
import { drawStatus } from './statusGlyph.js'
import { phases } from './taskState.js'
import { drawDetailIcon } from './detailIcons.js'
import claudeIcon from './agents/claude.png'
import codexIcon from './agents/codex.png'

const palette = {
  bg: '--overseer-review-bg', panel: '--overseer-review-panel', line: '--overseer-review-line',
  text: '--overseer-review-fg', muted: '--overseer-review-muted', hover: '--overseer-review-hover',
  focus: '--overseer-review-focus', fg: '--fg', surface: '--surface', raised: '--raised',
  border: '--border', page: '--bg',
  build: '--overseer-phase-build', fix: '--overseer-phase-fix', verify: '--overseer-phase-verify',
  review: '--overseer-phase-review', audit: '--overseer-phase-audit', sre: '--overseer-phase-sre',
  cleanup: '--overseer-phase-cleanup', timeline: '--overseer-timeline-label',
  working: '--overseer-working', attention: '--overseer-attention', inspecting: '--overseer-inspecting',
  sreInk: '--overseer-sre', done: '--overseer-done', track: '--overseer-line', orbPanel: '--overseer-panel',
}
const phaseColors = {
  build: 'build', implementing: 'build', fixing: 'fix', review_fix: 'fix', verify: 'verify', verifying: 'verify',
  review: 'review', technical_review: 'review', design_audit: 'audit', sre: 'sre', sre_gate: 'sre',
  sre_deploy: 'sre', cleanup: 'cleanup',
}
const marks = ['Building', 'Verifying', 'Reviewing', 'Complete']
const money = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' })
const providerIcons = { claude: claudeIcon, codex: codexIcon }

export function mountTaskDetail(host, getModel) {
  let observer
  let regions = []
  let pointer
  let listening
  let pendingFocus
  let scrollByKey
  const scroller = host.closest('.overseer-detail')

  const sketch = new P5((p) => {
    let colors
    let model
    const providers = {}
    const historyOffsets = new Map()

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

    function box(x, y, w, h, fill = colors.panel, stroke = colors.line, radius = 0) {
      if (fill) p.fill(fill)
      else p.noFill()
      if (stroke) p.stroke(stroke)
      else p.noStroke()
      p.strokeWeight(1)
      if (stroke) p.rect(x + .5, y + .5, w - 1, h - 1, radius)
      else p.rect(x, y, w, h, radius)
    }

    const contains = ({ x, y, w, h }) => pointer && pointer.x >= x && pointer.x <= x + w && pointer.y >= y && pointer.y <= y + h
    const outline = ({ x, y, w, h }) => box(x - 2, y - 2, w + 4, h + 4, null, colors.focus)
    function region(item, x, y, w, h) {
      const target = { ...item, x, y, w, h }
      regions.push(target)
      return target
    }

    function button(item, x, y, w, h) {
      const target = region({ ...item, click: !item.disabled }, x, y, w, h)
      p.push()
      if (item.disabled) p.drawingContext.globalAlpha = .48
      box(x, y, w, h, contains(target) && !item.disabled ? colors.raised : colors.surface, colors.border, 4)
      text(item.label, x + 9, y + h / 2, 13, colors.fg, p.NORMAL, w - 18)
      p.pop()
      if (model.focused.current === item.id) outline(target)
    }

    function header(x, y, w, draw) {
      const size = Math.max(16, Math.min(24, p.width * .04))
      p.textSize(11)
      p.textStyle(p.NORMAL)
      const statusWidth = p.textWidth(model.status) + 22
      const titleWidth = w - statusWidth - 12
      const title = wrap(model.title, titleWidth, size, p.BOLD)
      const repo = wrap(model.repo, titleWidth, 16)
      const titleStep = Math.ceil(size * 1.2)
      const height = 22 + title.length * titleStep + repo.length * 24
      if (draw) {
        const back = region({ id: 'close', click: true }, 16, 16, 36, 38)
        box(back.x, back.y, back.w, back.h, contains(back) ? colors.hover : colors.orbPanel, colors.track, 4)
        p.textAlign(p.CENTER, p.CENTER)
        text('×', back.x + back.w / 2, back.y + back.h / 2, 24, colors.working)
        p.textAlign(p.LEFT, p.CENTER)
        if (model.focused.current === 'close') outline(back)

        const statusX = x + w - statusWidth
        const statusY = y + height / 2
        p.stroke(colors.line)
        p.line(x, y, x + w, y)
        p.line(x, y + height, x + w, y + height)
        title.forEach((line, index) => text(line, x, y + 8 + titleStep * (index + .5), size, colors.text, p.BOLD))
        repo.forEach((line, index) => text(line, x, y + 12 + titleStep * title.length + 24 * (index + .5), 16, colors.muted))
        drawStatus(p, model.expandedStatus, statusX + 8, statusY, 14)
        text(model.status, statusX + 22, statusY, 11)
      }
      return y + height
    }

    function icon(item, x, y, w, tipAlign) {
      const target = region({ ...item, click: true, tipAlign }, x, y, w, 40)
      box(x, y, w, 40, contains(target) ? colors.hover : colors.bg)
      const color = item.active === false ? colors.muted : colors.text
      const provider = providers[item.provider]
      const center = x + w / 2
      const ctx = p.drawingContext
      if (provider?.complete && provider.naturalWidth) {
        ctx.save()
        ctx.imageSmoothingEnabled = false
        ctx.drawImage(provider, x + 7, y + 12, 16, 16)
        ctx.restore()
      }
      const iconX = provider ? x + w - 17 : item.active !== undefined ? center - 5 : center
      drawDetailIcon(p, item.icon, iconX, y + 20, item.icon === 'spec' ? 28 : 21, color)
      if (item.active !== undefined) {
        if (item.active) p.fill(color)
        else p.noFill()
        p.stroke(color)
        p.strokeWeight(1)
        p.circle(x + w - 9, y + 20, 5)
      }
      if (model.focused.current === item.id) outline(target)
    }

    function iconRow(items, x, y, w) {
      const widths = items.map((item) => item.provider ? 53 : item.active !== undefined ? 45 : 40)
      let px = x + (w - widths.reduce((sum, size) => sum + size, 0) - (items.length - 1) * 5) / 2
      items.forEach((item, index) => {
        icon(item, px, y, widths[index], index === 0 ? 'left' : index === items.length - 1 ? 'right' : 'center')
        px += widths[index] + 5
      })
    }

    function chart(x, y, w, h) {
      box(x, y, w, h)
      const series = model.costCheckpoints
      if (!series.length) {
        drawDetailIcon(p, 'cost', x + 18, y + h / 2, 18, colors.muted)
        const lines = wrap(model.usageLabel, w - 40, 13)
        lines.forEach((line, index) => text(line, x + 31, y + h / 2 + (index - (lines.length - 1) / 2) * 19, 13, colors.muted))
        return
      }
      const last = series.at(-1)
      const max = Math.max(2, Math.ceil(last.costUsd / 2) * 2)
      const mean = series.reduce((sum, point) => sum + point.costUsd, 0) / series.length
      const left = x + 47
      const right = x + w - 64
      const top = y + 22
      const bottom = y + h - 27
      const levelY = (value) => bottom - (bottom - top) * value / max
      p.textAlign(p.RIGHT, p.CENTER)
      for (const level of [0, max / 2, max]) {
        box(left, levelY(level), right - left, 1, colors.line, null)
        text(`$${level}`, left - 6, levelY(level), 10, colors.muted)
      }
      p.stroke(colors.focus)
      p.drawingContext.setLineDash([4, 4])
      p.line(left, levelY(mean), right + 9, levelY(mean))
      p.drawingContext.setLineDash([])
      let previousX = left
      let previousY = bottom
      p.strokeWeight(2.5)
      series.forEach((point, index) => {
        const px = left + (right - left) * (index + 1) / series.length
        const py = levelY(point.costUsd)
        p.stroke(colors[phaseColors[point.phase]] || colors.working)
        p.line(previousX, previousY, px, py)
        previousX = px
        previousY = py
      })
      p.noStroke()
      p.fill(colors[phaseColors[last.phase]] || colors.working)
      p.circle(right, levelY(last.costUsd), 5)
      const totalY = levelY(last.costUsd)
      const meanY = Math.max(totalY + 12, levelY(mean))
      text(money.format(last.costUsd), x + w - 10, totalY, 10, colors.timeline)
      text(money.format(mean), x + w - 10, meanY, 10, colors.focus)
      p.textAlign(p.LEFT, p.CENTER)
    }

    function timeline(x, y, w) {
      box(x, y, w, 65)
      if (!model.timeline.length) {
        const slot = (w - 20) / phases.length
        phases.forEach((phase, index) => {
          const px = x + 10 + slot * index
          const selected = model.phase === index
          const ink = model.ink === 'sre' ? colors.sreInk : colors[model.ink]
          drawStatus(p, marks[index], px + 8, y + 32, 16)
          text(phase, px + 20, y + 32, 13, selected ? ink : colors.muted, selected ? p.BOLD : p.NORMAL, slot - 22)
        })
        return
      }
      const total = model.wallSeconds > 0 ? model.wallSeconds : Math.max(1, ...model.timeline.map(({ end, start }) => end ?? start ?? 0))
      const scale = (seconds) => x + 15 + (w - 30) * Math.max(0, Math.min(1, seconds / total))
      p.stroke(colors.track)
      p.line(scale(0), y + 22, scale(total), y + 22)
      let hovered
      model.timeline.forEach(({ phase, start, end, active }, index, sessions) => {
        if (!Number.isFinite(start)) return
        const px = scale(start)
        const right = scale(end ?? (active ? total : start))
        const latest = index === sessions.length - 1
        const width = Math.max(1, right - px)
        box(px, y + (latest ? 15 : 18), width, latest ? 14 : 8, colors[phaseColors[phase]] || colors.muted, null)
        if (contains({ x: px, y: y + 9, w: width, h: 30 })) hovered = phase.replaceAll('_', ' ')
        if (latest) {
          const center = (px + right) / 2
          p.noStroke()
          p.fill(colors.text)
          p.triangle(center, y + 31, center - 4, y + 37, center + 4, y + 37)
        }
      })
      if (hovered) text(hovered, x + 15, y + 47, 11, colors.timeline)
      p.textAlign(p.RIGHT, p.CENTER)
      text(model.wallLabel, x + w - 15, y + 47, 11, colors.timeline)
      p.textAlign(p.LEFT, p.CENTER)
    }

    function timeComparison(x, y, w, h) {
      box(x, y, w, h)
      const top = y + (h - 88) / 2
      const scale = Math.max(1, ...model.metrics.map(({ seconds }) => seconds ?? 0))
      model.metrics.forEach((metric, index) => {
        const yy = top + index * 44
        const mid = yy + 22
        const target = region({ ...metric, click: true }, x + 9, yy, w - 18, 44)
        if (contains(target)) box(target.x, yy, target.w, target.h, colors.hover, null)
        if (index) box(target.x, yy, target.w, 1, colors.line, null)
        drawDetailIcon(p, index ? 'bot' : 'clock', x + 23, mid, 20, colors.text)
        const barWidth = w - 123
        if (Number.isFinite(metric.seconds)) {
          box(x + 43, mid - 4, barWidth, 8, colors.track, null)
          box(x + 43, mid - 4, barWidth * metric.seconds / scale, 8, index ? colors.muted : colors.text, null)
        }
        p.textAlign(p.RIGHT, p.CENTER)
        text(metric.value, x + w - 14, mid, 14)
        p.textAlign(p.LEFT, p.CENTER)
        if (model.focused.current === metric.id) outline(target)
      })
    }

    function rows(items, x, y, w, height, draw = true) {
      let cursor = x
      for (const item of items) {
        p.textSize(13)
        p.textStyle(p.NORMAL)
        const width = Math.min(w, Math.max(72, p.textWidth(item.label) + 20))
        if (cursor > x && cursor + width > x + w) { cursor = x; y += height + 8 }
        if (draw) button(item, cursor, y, width, height)
        cursor += width + 12
      }
      return items.length ? y + height : y
    }

    function response(x, y, w, draw) {
      const pad = 16
      const px = x + pad
      const inner = w - 2 * pad
      if (model.request) {
        const { question, needsTitle, reason, actions, inputLabel } = model.request
        if (needsTitle) {
          const lines = wrap(reason, inner, 15)
          const height = 47 + lines.length * 20
          if (draw) {
            box(x, y, w, height, colors.panel, null, 4)
            box(x, y, 3, height, colors.attention, null, 2)
            text(needsTitle, px, y + 23, 16, colors.attention, p.BOLD)
            lines.forEach((line, index) => text(line, px, y + 47 + index * 20, 15))
          }
          y += height + 8
        }

        if (question) {
          const title = wrap(question, inner, 16, p.BOLD)
          const choices = actions.filter((item) => item.choice !== undefined)
          const controls = y + 24 + title.length * 23
          const end = rows(choices, px, controls, inner, 32, false) + 12
          if (draw) {
            box(x, y, w, end - y, colors.panel, null, 4)
            title.forEach((line, index) => text(line, px, y + 23 + index * 23, 16, colors.text, p.BOLD))
            rows(choices, px, controls, inner, 32)
          }
          y = end + 8
        }

        if (inputLabel) {
          const replies = actions.filter((item) => item.choice === undefined)
          const fieldHeight = model.inputHeight()
          const controls = y + 51 + fieldHeight
          const end = rows(replies, px, controls, inner, 32, false) + 12
          if (draw) {
            box(x, y, w, end - y, colors.panel, null, 4)
            text(inputLabel, px, y + 23, 15)
            const field = region({ id: 'reply-input' }, px, y + 43, inner, fieldHeight)
            box(field.x, field.y, field.w, field.h, colors.page, colors.border, 4)
            if (model.focused.current === field.id) outline(field)
            model.positionInput(field)
            rows(replies, px, controls, inner, 32)
          }
          y = end + 8
        }
      }

      if (model.notice) {
        const lines = wrap(model.notice, w, 15)
        if (draw) lines.forEach((line, index) => text(line, x, y + 10 + index * 20, 15))
        y += lines.length * 20
      }
      if (model.clear) {
        if (draw) drawStatus(p, 'No pending request', x + w / 2, y + 53, 70, false, colors.text)
        y += 104
      }
      return y
    }

    function disclosure(item, x, y, w, h, draw) {
      const { label, open, id } = item
      const lines = wrap(label, w - (id ? 18 : 0), 14)
      if (draw) {
        const target = id && region({ id, click: true }, x, y, w, h)
        if (id) {
          p.noStroke()
          p.fill(colors.text)
          if (open) p.triangle(x, y + 10, x + 10, y + 10, x + 5, y + 17)
          else p.triangle(x, y + 8, x, y + 18, x + 8, y + 13)
          if (model.focused.current === id) outline(target)
        }
        lines.forEach((line, index) => text(line, x + (id ? 16 : 0), y + 13 + index * 18, 14))
      }
      return Math.max(h, lines.length * 18 + 8)
    }

    function requestSummary(x, y, w, draw) {
      const { label, options, open } = model.summary
      const details = open ? wrap(options.join(' · '), w - 32, 11) : []
      const item = { label, open, id: options.length ? 'request-summary' : null }
      const summaryHeight = disclosure(item, x + 8, y + 8, w - 16, 32, false)
      const height = 16 + summaryHeight + details.length * 16
      if (draw) {
        box(x, y, w, height)
        disclosure(item, x + 8, y + 8, w - 16, summaryHeight, true)
        details.forEach((line, index) => text(line, x + 24, y + 8 + summaryHeight + index * 16, 11, colors.muted))
      }
      return y + height
    }

    function histories(x, y, w, draw) {
      const stack = p.width <= 740
      const gap = 12
      const width = stack ? w : (w - (model.history.length - 1) * gap) / model.history.length
      let bottom = y
      for (const [index, item] of model.history.entries()) {
        const px = stack ? x : x + index * (width + gap)
        const py = stack && index ? bottom + gap : y
        const entries = item.open ? item.rows.map((entry) => ({
          ...entry, lines: entry.text ? wrap(entry.text, width - 28, 14) : [],
        })) : []
        const label = item.label + (item.rows.length ? ` · ${item.rows.length}` : '')
        const summary = { ...item, label }
        const heading = disclosure(summary, px + 8, py + 14, width - 16, 29, false)
        const entriesHeight = entries.reduce((height, entry) => height + 37 + entry.lines.length * 19, 0)
        const contentHeight = item.open ? (entries.length ? Math.min(304, entriesHeight) : 21) : 0
        const height = 28 + heading + contentHeight
        if (draw) {
          box(px, py, width, height)
          disclosure(summary, px + 8, py + 14, width - 16, heading, true)
          const start = py + 14 + heading
          if (item.open && !entries.length) text('None recorded', px + 8, start + 10, 14, colors.muted)
          if (entries.length) {
            const scroll = entriesHeight - contentHeight
            const offset = Math.min(historyOffsets.get(item.id) || 0, scroll)
            const area = region({ history: item.id, scroll }, px + 8, start, width - 16, contentHeight)
            const ctx = p.drawingContext
            ctx.save()
            ctx.beginPath()
            ctx.rect(area.x, area.y, area.w, area.h)
            ctx.clip()
            let row = start - offset
            for (const entry of entries) {
              const dateWidth = p.textWidth(entry.date)
              const nameWidth = area.w - dateWidth - 14
              const splitHeading = nameWidth < 90
              box(area.x, row, area.w, 1, colors.line, null)
              text(entry.label, area.x, row + 12, 14, colors.text, p.BOLD, splitHeading ? area.w : nameWidth)
              if (entry.date) {
                p.textAlign(p.RIGHT, p.CENTER)
                text(entry.date, area.x + area.w - 7, row + (splitHeading ? 28 : 12), 12, colors.muted)
                p.textAlign(p.LEFT, p.CENTER)
              }
              entry.lines.forEach((line, index) => text(line, area.x, row + 42 + index * 19, 14, colors.muted))
              row += 37 + entry.lines.length * 19
            }
            ctx.restore()
            if (scroll > 0) {
              const thumb = Math.max(16, contentHeight * contentHeight / entriesHeight)
              box(area.x + area.w - 3, start + (contentHeight - thumb) * offset / scroll, 3, thumb, colors.muted, null)
            }
          }
        }
        bottom = Math.max(bottom, py + height)
      }
      return bottom
    }

    function layout(draw) {
      const narrow = p.width <= 510
      const width = Math.min(728, p.width - (narrow ? 18 : 26))
      const x = Math.round((p.width - width) / 2)
      let y = header(x, p.width <= 840 ? 58 : 13, width, draw) + 9
      y = requestSummary(x, y, width, draw) + 7
      const signalWidth = Math.round((width - 7) * 2 / 3)
      if (draw) {
        box(x, y, signalWidth, 58)
        box(x + signalWidth + 7, y, width - signalWidth - 7, 58)
        iconRow(model.signals, x, y + 9, signalWidth)
        iconRow(model.links, x + signalWidth + 7, y + 9, width - signalWidth - 7)
        timeline(x, y + 65, width)
      }
      y += 137
      const chartWidth = narrow ? width : Math.floor((width - 7) / 2)
      const chartHeight = model.costCheckpoints.length ? 175 : 106
      const timeHeight = narrow ? 106 : chartHeight
      const timeY = narrow ? y + chartHeight + 7 : y
      if (draw) {
        chart(x, y, chartWidth, chartHeight)
        timeComparison(narrow ? x : x + chartWidth + 7, timeY, narrow ? width : width - chartWidth - 7, timeHeight)
      }
      y = histories(x, timeY + timeHeight + 7, width, draw) + 10
      const height = response(x, y, width, false) - y
      y = Math.max(y, scroller.clientHeight - height - 13)
      return response(x, y, width, draw) + 13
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
    function scrollHistory(area, delta) {
      const offset = Math.min(historyOffsets.get(area.history) || 0, area.scroll)
      const next = Math.min(area.scroll, Math.max(0, offset + delta))
      if (next === offset) return false
      historyOffsets.set(area.history, next)
      p.redraw()
      return true
    }
    function wheel(event) {
      const area = regions.find((item) => item.scroll > 0 && contains(item))
      if (area && scrollHistory(area, event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? area.h : 1))) {
        event.preventDefault()
      }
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
      p.canvas.addEventListener('wheel', wheel, { passive: false })
      scrollByKey = (id, key) => {
        const area = regions.find((item) => item.history === id && item.scroll > 0)
        if (!area) return false
        const delta = { ArrowUp: -24, ArrowDown: 24, PageUp: -area.h, PageDown: area.h, Home: -Infinity, End: Infinity }[key]
        return delta !== undefined && scrollHistory(area, delta)
      }
      window.addEventListener('resize', resize)
      document.fonts?.ready.then(() => { if (listening) resize() })
      listening = () => window.removeEventListener('resize', resize)
      for (const [key, src] of Object.entries(providerIcons)) {
        const provider = new Image()
        provider.onload = () => { if (listening) resize() }
        provider.src = src
        providers[key] = provider
      }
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
      p.textFont(style.getPropertyValue('--font-mono').split(',')
        .map((font) => font.trim().replace(/^["']|["']$/g, '').replaceAll(' ', '\\000020')).join(','))
      p.textAlign(p.LEFT, p.CENTER)
      p.textStyle(p.NORMAL)
      const height = Math.ceil(layout(false))
      if (p.height !== height) p.resizeCanvas(width, height, true)
      p.background(colors.bg)
      regions = []
      layout(true)
      const hovered = regions.findLast(contains)
      const active = hovered?.tip ? hovered : regions.find(({ id, tip }) => tip && id &&
        (id === model.openTip || id === model.focused.current))
      p.canvas.style.cursor = hovered?.click ? 'pointer' : 'default'
      if (active?.tip) {
        const maxWidth = Math.min(192, p.width * .36)
        const lines = wrap(active.tip, maxWidth - 14, 11)
        const tipWidth = Math.min(maxWidth, Math.max(...lines.map((line) => p.textWidth(line))) + 14)
        const centered = active.x + (active.w - tipWidth) / 2
        const aligned = active.tipAlign === 'left' ? active.x : active.tipAlign === 'right' ? active.x + active.w - tipWidth : centered
        const tipX = Math.max(6, Math.min(p.width - tipWidth - 6, aligned))
        const tipY = active.y + active.h + 4
        box(tipX, tipY, tipWidth, lines.length * 14 + 8)
        p.textAlign(p.CENTER, p.CENTER)
        lines.forEach((line, index) => text(line, tipX + tipWidth / 2, tipY + 11 + index * 14, 11))
        p.textAlign(p.LEFT, p.CENTER)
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
    scroll: (id, key) => scrollByKey?.(id, key),
    focus: (id) => { pendingFocus = id; sketch.redraw() },
    remove: () => { observer?.disconnect(); listening?.(); listening = null; sketch.remove() },
  }
}
