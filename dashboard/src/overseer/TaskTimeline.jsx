import { useEffect, useRef } from 'react'
import P5 from 'p5'

const colors = {
  build: '#3ddc84',
  implementing: '#3ddc84',
  fixing: '#f05bf0',
  verify: '#e9edf2',
  verifying: '#e9edf2',
  review: '#8f6bff',
  design_audit: '#5edacf',
  technical_review: '#8f6bff',
  sre: '#ff9f0a',
  sre_gate: '#ff9f0a',
  sre_deploy: '#ff9f0a',
  cleanup: '#7a8188',
}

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
        p.createCanvas(width(), 4)
        p.noLoop()
        observer = new ResizeObserver(() => p.resizeCanvas(width(), 4))
        observer.observe(element)
      }
      p.draw = () => {
        p.background('#284333')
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

export default function TaskTimeline({ sessions = [], wallSeconds = 0 }) {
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
        p.stroke('#3b7347')
        p.line(x(0), 13, x(total), 13)
        p.noStroke()
        spans.forEach((span, index) => {
          if (!span) return
          p.fill(colors[span.phase.toLowerCase().replaceAll(' ', '_')] || '#3a3f44')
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
          p.fill('#cbe7cc')
          p.text(spans[hovered].phase, 6, 42)
        }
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
  }, [sessions, wallSeconds])

  if (!sessions.length) return null

  return <div className="overseer-task-timeline">
    <div ref={host} aria-hidden="true" />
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
