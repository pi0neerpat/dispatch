import { __iconNode as activity } from 'lucide-react/dist/esm/icons/activity.js'
import { __iconNode as bot } from 'lucide-react/dist/esm/icons/bot.js'
import { __iconNode as clock } from 'lucide-react/dist/esm/icons/clock.js'
import { __iconNode as cost } from 'lucide-react/dist/esm/icons/circle-dollar-sign.js'
import { __iconNode as cpu } from 'lucide-react/dist/esm/icons/cpu.js'
import { __iconNode as eye } from 'lucide-react/dist/esm/icons/eye.js'
import { __iconNode as github } from 'lucide-react/dist/esm/icons/github.js'
import { __iconNode as opus } from 'lucide-react/dist/esm/icons/book-open-text.js'
import { __iconNode as sol } from 'lucide-react/dist/esm/icons/sun.js'
import { __iconNode as sonnet } from 'lucide-react/dist/esm/icons/file-text.js'
import { __iconNode as terra } from 'lucide-react/dist/esm/icons/earth.js'

const icons = {
  activity, bot, clock, cost, cpu, eye, github, opus, sol, sonnet, terra,
  spec: [['path', { d: 'M6 2.6h7.7L18 6.9v14.5H6Z M13.7 2.6v4.3H18 M8.6 11.1h6.8 M8.6 14.6h6.8 M8.6 18h4.3' }]],
  'request-activity': [['path', { d: 'M2 13h5l3-7 4 12 3-5h5' }]],
  'request-eye': [['path', { d: 'M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12Z' }], ['circle', { cx: 12, cy: 12, r: 2.5 }]],
  'request-custom': [['path', { d: 'M5 16l-1 4 4-1L20 7l-3-3Z M15 6l3 3' }]],
  'request-confirm': [['path', { d: 'M4 12h15m-6-6 6 6-6 6' }]],
  'request-sent': [['path', { d: 'm5 12 5 5 9-10' }]],
}
const outlines = new Map()

export function drawDetailIcon(p, name, x, y, size, color) {
  if (!outlines.has(name)) {
    const outline = new Path2D()
    for (const [tag, attrs] of icons[name] ?? icons.cpu) {
      if (tag === 'path') outline.addPath(new Path2D(attrs.d))
      if (tag === 'circle') {
        outline.moveTo(+attrs.cx + +attrs.r, +attrs.cy)
        outline.arc(+attrs.cx, +attrs.cy, +attrs.r, 0, Math.PI * 2)
      }
      if (tag === 'rect') outline.roundRect(+attrs.x, +attrs.y, +attrs.width, +attrs.height, +(attrs.rx ?? 0))
      if (tag === 'line') {
        outline.moveTo(+attrs.x1, +attrs.y1)
        outline.lineTo(+attrs.x2, +attrs.y2)
      }
      if (tag === 'polyline') {
        const [x, y, ...points] = attrs.points.split(/\s+/).map(Number)
        outline.moveTo(x, y)
        for (let i = 0; i < points.length; i += 2) outline.lineTo(points[i], points[i + 1])
      }
    }
    outlines.set(name, outline)
  }
  const ctx = p.drawingContext
  ctx.save()
  ctx.translate(x - size / 2, y - size / 2)
  ctx.scale(size / 24, size / 24)
  ctx.strokeStyle = color
  ctx.lineWidth = name.startsWith('request-') ? 1.6 : name === 'spec' ? 1.45 : 1.8
  ctx.lineJoin = ctx.lineCap = 'round'
  ctx.stroke(outlines.get(name))
  ctx.restore()
}
