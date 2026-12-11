import { useEffect, useRef } from 'react'
import P5 from 'p5'

const colors = {
  build: '--overseer-phase-build',
  implementing: '--overseer-phase-build',
  fixing: '--overseer-phase-fix',
  verify: '--overseer-phase-verify',
  verifying: '--overseer-phase-verify',
  review: '--overseer-phase-review',
  design_audit: '--overseer-phase-audit',
  technical_review: '--overseer-phase-review',
  sre: '--overseer-phase-sre',
  sre_gate: '--overseer-phase-sre',
  sre_deploy: '--overseer-phase-sre',
  cleanup: '--overseer-phase-cleanup',
}

const cssColor = (element, property, fallback) =>
  getComputedStyle(element).getPropertyValue(property).trim() || fallback

const readable = (phase) => String(phase || 'Unknown phase').replaceAll('_', ' ')
const formatDuration = (seconds) => {
  const rounded = Math.max(0, Math.round(seconds))
  const hours = Math.floor(rounded / 3600)
  const minutes = Math.floor(rounded / 60) % 60
  const remainder = rounded % 60
  return hours ? `${hours}h ${minutes}m` : minutes ? `${minutes}m ${remainder}s` : `${remainder}s`
}

const visuallyHidden = {
  position: 'absolute',
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: 'hidden',
  clip: 'rect(0, 0, 0, 0)',
  whiteSpace: 'nowrap',
  border: 0,
}

export function DurationTrack({ fraction }) {
  const host = useRef(null)
  const latest = useRef(fraction)
  const sketch = useRef(null)

  useEffect(() => {
    const element = host.current
    const color = getComputedStyle(element).color
    const width = () => Math.max(1, element.clientWidth)
    let observer
    sketch.current = new P5((p) => {
      p.setup = () => {
        p.createCanvas(width(), 8)
        p.noLoop()
        observer = new ResizeObserver(() => p.resizeCanvas(width(), 8))
        observer.observe(element)
      }
      p.draw = () => {
        p.background(cssColor(element, '--overseer-line', '#284333'))
        p.noStroke()
        p.fill(color)
        p.rect(0, 0, p.width * latest.current, p.height)
      }
    }, element)
    return () => {
      observer?.disconnect()
      sketch.current.remove()
      sketch.current = null
    }
  }, [])

  useEffect(() => {
    latest.current = fraction
    sketch.current?.redraw()
  }, [fraction])

  return <span ref={host} className="cockpit-time-track" aria-hidden="true" />
}

export function SpecMark() {
  const host = useRef(null)

  useEffect(() => {
    const element = host.current
    const sketch = new P5((p) => {
      p.setup = () => {
        p.pixelDensity(1)
        p.createCanvas(28, 28)
        p.noLoop()
        p.canvas.setAttribute('aria-hidden', 'true')
      }
      p.draw = () => {
        p.clear()
        p.noFill()
        p.stroke(getComputedStyle(element).color)
        p.strokeWeight(1.7)
        p.strokeJoin(p.ROUND)
        p.beginShape()
        for (const [x, y] of [[7, 3], [16, 3], [21, 8], [21, 25], [7, 25]]) p.vertex(x, y)
        p.endShape(p.CLOSE)
        p.line(16, 3, 16, 8)
        p.line(16, 8, 21, 8)
        p.line(10, 13, 18, 13)
        p.line(10, 17, 18, 17)
        p.line(10, 21, 15, 21)
      }
    }, element)
    return () => sketch.remove()
  }, [])

  return <span ref={host} className="cockpit-spec-mark" aria-hidden="true" />
}

export default function TaskTimeline({ sessions = [], wallSeconds = 0, wallLabel = '' }) {
  const host = useRef(null)

  useEffect(() => {
    if (!host.current || !sessions.length) return undefined

    const total = Number.isFinite(wallSeconds) && wallSeconds > 0
      ? wallSeconds
      : Math.max(1, ...sessions.map(({ end, start }) => end ?? start ?? 0))
    const spans = sessions.map((session) => {
      if (!Number.isFinite(session.start)) return null
      const start = Math.max(0, Math.min(total, session.start))
      const end = session.end == null && session.active
        ? total
        : Number.isFinite(session.end) ? Math.max(start, Math.min(total, session.end)) : start
      return { phase: readable(session.phase), start, end }
    })
    const latest = spans.length - 1
    let hovered = -1
    let observer

    const sketch = new P5((p) => {
      const x = (seconds) => 6 + (p.width - 12) * seconds / total
      const barTop = (index) => index === latest ? 6 : 9
      const barHeight = (index) => index === latest ? 14 : 8

      p.setup = () => {
        p.pixelDensity(1)
        p.createCanvas(Math.max(1, host.current.clientWidth), 47).parent(host.current)
        p.noLoop()
        p.canvas.setAttribute('aria-hidden', 'true')
        observer = new ResizeObserver(() => {
          const width = Math.max(1, host.current?.clientWidth || 1)
          if (p.width !== width) p.resizeCanvas(width, 47)
          p.redraw()
        })
        observer.observe(host.current)
      }

      p.draw = () => {
        p.clear()
        p.stroke(cssColor(host.current, '--overseer-line', '#3b7347'))
        p.line(x(0), 13, x(total), 13)
        p.noStroke()
        spans.forEach((span, index) => {
          if (!span) return
          p.fill(cssColor(host.current, colors[span.phase.toLowerCase().replaceAll(' ', '_')], '#3a3f44'))
          p.rect(x(span.start), barTop(index), Math.max(1, x(span.end) - x(span.start)), barHeight(index))
        })
        if (spans[latest]) {
          const { start, end } = spans[latest]
          const center = x((start + end) / 2)
          p.fill('#9deb9b')
          p.triangle(center, 22, center - 4, 28, center + 4, 28)
        }
        if (hovered >= 0) {
          p.textFont('monospace')
          p.textSize(11)
          p.textAlign(p.LEFT)
          p.fill(cssColor(host.current, '--overseer-timeline-label', '#cbe7cc'))
          p.text(spans[hovered].phase, 6, 42)
        }
        p.textFont('monospace')
        p.textSize(11)
        p.textAlign(p.RIGHT)
        p.fill(cssColor(host.current, '--overseer-timeline-label', '#cbe7cc'))
        p.text(wallLabel, p.width - 6, 42)
      }

      p.mouseMoved = () => {
        if (p.touches?.length) return
        hovered = spans.findIndex((span, index) =>
          span && p.mouseY >= barTop(index) && p.mouseY <= barTop(index) + barHeight(index) &&
          p.mouseX >= x(span.start) && p.mouseX <= Math.max(x(span.start) + 1, x(span.end)))
        p.redraw()
      }
      p.mouseOut = () => {
        if (hovered !== -1) {
          hovered = -1
          p.redraw()
        }
      }
    }, host.current)

    return () => {
      observer?.disconnect()
      sketch.remove()
    }
  }, [sessions, wallSeconds, wallLabel])

  if (!sessions.length) return null

  return <div className="overseer-task-timeline">
    <div ref={host} aria-hidden="true" />
    {wallLabel && <span style={visuallyHidden}>Wall clock {wallLabel}</span>}
    <ol aria-label="Actual phase sessions in order" style={visuallyHidden}>
      {sessions.map((session, index) => {
        const start = Number.isFinite(session.start) ? session.start : 0
        return <li key={`${session.phase}-${start}-${index}`}>
          {readable(session.phase)}, {Number.isFinite(session.seconds) ? formatDuration(session.seconds) : 'duration unavailable'}
          {index === sessions.length - 1 ? ', latest session' : ''}
        </li>
      })}
    </ol>
  </div>
}
