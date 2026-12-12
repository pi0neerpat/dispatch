export const statusColors = {
  'Queued': '#a0ada5',
  'Building': '#8fd4a4',
  'Verifying': '#eff6f1',
  'Reviewing': '#c99df4',
  'Design audit': '#80d9d7',
  'Review fix': '#f6bd6d',
  'Blocked': '#f6bd6d',
  'Needs attention': '#ff9784',
  'Inspecting': '#80d9d7',
  'SRE active': '#f694ed',
  'Cleaning up': '#a0ada5',
  'Complete': '#8fd4a4',
  'Failed': '#ff9784',
  'Cancelled': '#a0ada5',
  'No pending request': '#a0ada5',
}

export function drawStatus(p, state, x, y, size = 20, outline = false, color = statusColors[state] ?? statusColors.Queued) {
  p.push()
  p.translate(x, y)
  p.scale(size / 20)
  p.stroke(color)
  p.strokeWeight(outline ? 1.25 : 2)
  p.noFill()
  p.rectMode(p.CENTER)

  switch (state) {
    case 'Building':
      if (!outline) p.fill(color)
      p.circle(0, 0, 8)
      break
    case 'Verifying':
      p.rect(0, 0, 12, 12, outline ? 0 : 2)
      break
    case 'Reviewing':
      p.quad(0, -8, 8, 0, 0, 8, -8, 0)
      if (outline) p.point(0, 0)
      break
    case 'Inspecting':
      p.circle(0, 0, 16)
      p.ellipse(0, 0, 7, 16)
      p.line(-8, 0, 8, 0)
      break
    case 'Design audit':
      p.arc(0, 4, 19, 17, p.PI + .42, p.TWO_PI - .42)
      p.arc(0, -4, 19, 17, .42, p.PI - .42)
      p.circle(0, 0, 5)
      break
    case 'Review fix':
    case 'Needs attention':
    case 'Failed':
      p.triangle(0, -9, 9, 8, -9, 8)
      if (state === 'Review fix') p.line(-3, 3, 3, 3)
      if (state === 'Failed') {
        p.line(0, -2, 0, 2)
        p.point(0, 5)
      }
      break
    case 'Blocked':
      p.circle(0, 0, 15)
      p.line(-4, 0, 4, 0)
      break
    case 'Awaiting approval':
      p.arc(0, 0, 15, 15, .4, p.TWO_PI - .4)
      p.line(0, 0, 5, 0)
      p.line(0, 0, 0, -4)
      break
    case 'SRE active':
      p.line(-7, 0, 7, 0)
      p.line(0, -7, 0, 7)
      break
    case 'Cleaning up':
      p.line(-6, -5, 6, -5)
      p.line(-4, 0, 4, 0)
      p.line(-2, 5, 2, 5)
      break
    case 'Complete':
      p.line(-6, 0, -2, 4)
      p.line(-2, 4, 7, -5)
      break
    case 'Cancelled':
      p.line(-5, -5, 5, 5)
      p.line(5, -5, -5, 5)
      break
    case 'No pending request':
      p.rect(0, 4, 17, 7, 1)
      p.line(-8, 1, -5, -5)
      p.line(8, 1, 5, -5)
      p.line(-5, -5, 5, -5)
      break
    default:
      p.circle(0, 0, 12)
  }
  p.pop()
}
