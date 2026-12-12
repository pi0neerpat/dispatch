import P5 from 'p5'
import { drawStatus } from './statusGlyph.js'
import { phases } from './taskState.js'
import { drawDetailIcon } from './detailIcons.js'
import { duration } from './duration.js'
import { elapsedPosition } from './elapsedPosition.js'
import { costSpans } from './costSpans.js'
import claudeIcon from './agents/claude.png'
import codexIcon from './agents/codex.png'

const palette = {
  bg: '--overseer-review-bg', panel: '--overseer-review-panel', line: '--overseer-review-line',
  text: '--overseer-review-fg', muted: '--overseer-review-muted', hover: '--overseer-review-hover',
  focus: '--overseer-review-focus', fg: '--fg', surface: '--surface', raised: '--raised',
  border: '--border', page: '--bg', idle: '--muted',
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
const inbox = { base: '#08140d', control: '#0c1b11', border: '#3b7347', ink: '#9deb9b', focus: '#ffcc71' }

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

    const workflowSpan = () => model.wallSeconds > 0 ? model.wallSeconds : Math.max(1,
      ...model.timeline.map(({ end, start }) => end ?? start ?? 0), model.costCheckpoints.at(-1)?.elapsed ?? 0)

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
      const mean = model.meanCost
      const max = Math.max(2, Math.ceil(Math.max(last.costUsd, mean ?? 0) / 2) * 2)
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
      if (Number.isFinite(mean)) {
        p.stroke(colors.focus)
        p.drawingContext.setLineDash([4, 4])
        p.line(left, levelY(mean), right + 9, levelY(mean))
        p.drawingContext.setLineDash([])
      }
      let previousY = bottom
      const total = workflowSpan()
      const scale = (seconds) => elapsedPosition(seconds, total, left, right)
      const phaseInk = (phase) => colors[phaseColors[phase]] || colors.working
      p.strokeWeight(2.5)
      for (const { start, end, costUsd, session } of costSpans(series, model.timeline, total)) {
        const py = levelY(costUsd)
        p.stroke(session ? phaseInk(session.phase) : colors.idle)
        p.drawingContext.setLineDash(session ? [] : [1, 5])
        p.line(scale(start), py, scale(end), py)
      }
      p.drawingContext.setLineDash([])
      for (const point of series) {
        const px = scale(point.elapsed)
        const py = levelY(point.costUsd)
        p.stroke(phaseInk(point.phase))
        p.line(px, previousY, px, py)
        previousY = py
      }
      p.noStroke()
      p.fill(phaseInk(last.phase))
      p.circle(right, levelY(last.costUsd), 5)
      const totalY = levelY(last.costUsd)
      text(money.format(last.costUsd), x + w - 10, totalY, 10, colors.timeline)
      if (Number.isFinite(mean)) {
        const meanY = mean > last.costUsd ? Math.min(totalY - 12, levelY(mean)) : Math.max(totalY + 12, levelY(mean))
        text(money.format(mean), x + w - 10, meanY, 10, colors.focus)
      }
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
      const total = workflowSpan()
      const scale = (seconds) => elapsedPosition(seconds, total, x + 15, x + w - 15)
      p.stroke(colors.track)
      p.line(scale(0), y + 22, scale(total), y + 22)
      let hovered
      model.timeline.forEach(({ phase, start, end, active, model: sessionModel }, index, sessions) => {
        if (!Number.isFinite(start)) return
        const px = scale(start)
        const right = scale(end ?? (active ? total : start))
        const latest = index === sessions.length - 1
        const width = Math.max(1, right - px)
        box(px, y + (latest ? 15 : 18), width, latest ? 14 : 8, colors[phaseColors[phase]] || colors.muted, null)
        if (contains({ x: px, y: y + 9, w: width, h: 30 })) hovered = [phase?.replaceAll('_', ' '), sessionModel].filter(Boolean).join(' · ')
        if (latest) {
          const center = (px + right) / 2
          p.noStroke()
          p.fill(colors.text)
          p.triangle(center, y + 31, center - 4, y + 37, center + 4, y + 37)
        }
      })
      if (hovered) text(hovered, x + 15, y + 47, 11, colors.timeline, p.NORMAL, w - 45 - p.textWidth(model.wallLabel))
      p.textAlign(p.RIGHT, p.CENTER)
      text(model.wallLabel, x + w - 15, y + 47, 11, colors.timeline)
      p.textAlign(p.LEFT, p.CENTER)
    }

    function timeComparison(x, y, w, h) {
      box(x, y, w, h)
      const top = y + (h - 88) / 2
      const scale = Math.max(1, ...model.metrics.flatMap(({ seconds, average }) => [seconds ?? 0, average ?? 0]))
      p.textSize(14)
      p.textStyle(p.NORMAL)
      const labelWidth = Math.max(66, ...model.metrics.map(({ value }) => p.textWidth(value) + 8))
      const barWidth = Math.max(0, w - 57 - labelWidth)
      const barStart = x + 43
      model.metrics.forEach((metric, index) => {
        const yy = top + index * 44
        const mid = yy + 22
        const target = region({ ...metric, click: true }, x + 9, yy, w - 18, 44)
        if (contains(target)) box(target.x, yy, target.w, target.h, colors.hover, null)
        if (index) box(target.x, yy, target.w, 1, colors.line, null)
        drawDetailIcon(p, index ? 'bot' : 'clock', x + 23, mid, 20, colors.text)
        if (Number.isFinite(metric.seconds) || Number.isFinite(metric.average)) {
          box(barStart, mid - 4, barWidth, 8, colors.track, null)
        }
        if (Number.isFinite(metric.seconds)) {
          box(barStart, mid - 4, barWidth * metric.seconds / scale, 8, index ? colors.muted : colors.text, null)
        }
        if (Number.isFinite(metric.average)) {
          const markerX = elapsedPosition(metric.average, scale, barStart, barStart + barWidth)
          p.stroke(colors.focus)
          p.drawingContext.setLineDash([4, 4])
          p.line(markerX, mid - 9, markerX, mid + 9)
          p.drawingContext.setLineDash([])
          const label = duration(metric.average)
          p.textSize(10)
          const labelX = Math.max(barStart, Math.min(markerX + 4, barStart + barWidth - p.textWidth(label)))
          text(label, labelX, mid - 15, 10, colors.focus, p.NORMAL, barWidth)
        }
        p.textAlign(p.RIGHT, p.CENTER)
        text(metric.value, x + w - 14, mid, 14)
        p.textAlign(p.LEFT, p.CENTER)
        if (model.focused.current === metric.id) outline(target)
      })
    }

    function requestControl(item, x, y, w, h) {
      const target = region({ id: item.id, click: !!item.id && !item.disabled }, x, y, w, h)
      p.push()
      if (item.disabled) p.drawingContext.globalAlpha = .45
      const ink = item.selected ? inbox.base : inbox.ink
      const accent = item.id === 'reply-confirm' || target.click && contains(target)
      box(x, y, w, h, item.selected ? inbox.ink : inbox.control, accent ? inbox.ink : inbox.border, 3)
      if (item.icon) {
        drawDetailIcon(p, `request-${item.icon}`, x + w / 2, y + h / 2, 21, item.sender ? inbox.focus : ink)
      } else {
        box(x + 12, y + (h - 10) / 2, 10, 10, item.selected ? ink : null, ink)
        item.lines.forEach((line, index) => {
          text(line, x + 32, y + h / 2 + (index - (item.lines.length - 1) / 2) * 20, 15, ink)
        })
      }
      p.pop()
      if (item.id && model.focused.current === item.id) {
        box(x - 3, y - 3, w + 6, h + 6, null, inbox.focus, 5)
      }
    }

    function response(x, y, w, draw) {
      if (model.request) {
        const { question, sender, switchable, actions, custom, canWrite, confirmDisabled, pending, sent } = model.request
        const size = Math.min(w, 555)
        const left = x + (w - size) / 2
        const px = left + 19
        const route = px + 43
        const right = left + size - 19
        const prompt = wrap(question, right - px - 56, 17)
        const titleHeight = Math.max(44, prompt.length * 23)
        const start = y + 19 + titleHeight + 14
        let next = start
        const rows = actions.map((item) => {
          const lines = wrap(item.label, right - route - 44, 15)
          const h = Math.max(44, lines.length * 20 + 16)
          const row = { ...item, lines, y: next, h }
          next += h + 6
          return row
        })
        if (rows.length) next -= 6
        const fieldY = next + 10
        const fieldHeight = custom ? model.inputHeight() : 0
        const footer = (custom ? fieldY + fieldHeight : next) + 15
        const end = footer + 44 + 19
        if (draw) {
          box(left, y, size, end - y, inbox.base, inbox.border, 8)
          requestControl({ icon: sender, sender: true, id: switchable ? 'reply-sender' : null },
            px, y + 19 + (titleHeight - 44) / 2, 44, 44)
          prompt.forEach((line, index) => text(line, px + 56,
            y + 19 + titleHeight / 2 + (index - (prompt.length - 1) / 2) * 23, 17, inbox.ink))
          const last = rows.at(-1)
          if (last) {
            p.stroke(inbox.border)
            p.strokeWeight(1)
            p.line(px + 10, start, px + 10, last.y + last.h / 2)
          }
          for (const row of rows) {
            const middle = row.y + row.h / 2
            p.stroke(row.selected ? inbox.ink : inbox.border)
            p.strokeWeight(row.selected ? 2 : 1)
            p.line(px + 10, middle, px + 36, middle)
            box(px + 33, middle - 3, 6, 6, row.selected ? inbox.ink : inbox.base, row.selected ? inbox.ink : inbox.border)
            requestControl(row, route, row.y, right - route, row.h)
          }
          if (custom) {
            const field = region({ id: 'reply-input' }, route, fieldY, right - route, fieldHeight)
            box(field.x, field.y, field.w, field.h, inbox.control, inbox.border, 3)
            if (model.focused.current === field.id) outline(field)
            model.positionInput(field)
          }
          requestControl({ id: 'reply-custom', icon: 'custom', disabled: !canWrite || pending || sent }, route, footer, 49, 44)
          requestControl({ id: 'reply-confirm', icon: sent ? 'sent' : 'confirm', disabled: confirmDisabled }, right - 49, footer, 49, 44)
        }
        y = end
      }

      if (model.notice && (model.error || !model.request)) {
        const lines = wrap(model.notice, w, 15)
        if (draw) lines.forEach((line, index) => text(line, x, y + 10 + index * 20, 15))
        y += lines.length * 20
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
      if (model.summary) y = requestSummary(x, y, width, draw) + 7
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
