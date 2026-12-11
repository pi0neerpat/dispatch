import { taskState } from './taskState.js'

const radius = 118
const turn = Math.PI * 2
const smooth = (n) => n * n * (3 - 2 * n)
const clamp = (n) => Math.max(0, Math.min(1, n))
const angleBetween = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from))

function rotate([x, y, z], pitch, yaw) {
  const vertical = y * Math.cos(pitch) - z * Math.sin(pitch)
  const depth = y * Math.sin(pitch) + z * Math.cos(pitch)
  return [x * Math.cos(yaw) + depth * Math.sin(yaw), vertical, depth * Math.cos(yaw) - x * Math.sin(yaw)]
}

function wireGrid(point, rings, ribs) {
  const lines = []
  const add = (at) => {
    for (let i = 0; i < 32; i++) lines.push(at(turn * i / 32), at(turn * (i + 1) / 32))
  }
  for (const ring of rings) add((azimuth) => point(azimuth, ring))
  for (const rib of ribs) add((angle) => point(rib, angle))
  return lines
}

const angles = (count) => Array.from({ length: count }, (_, i) => turn * i / count)
const shells = wireGrid((t, a) => [Math.cos(a) * Math.cos(t), Math.sin(a), Math.cos(a) * Math.sin(t)],
  angles(12).slice(1).map((a) => a / 2 - Math.PI / 2), angles(18).slice(0, 9))
const torus = wireGrid((t, a) => {
  const span = 0.71 + 0.29 * Math.cos(a)
  return [span * Math.cos(t), 0.45 * Math.sin(a), span * Math.sin(t)]
}, angles(16), angles(16))

export function mountOrb(P5, node, scene, onReturn, onUnavailable) {
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  const root = node.parentElement
  const palette = getComputedStyle(root)
  const inks = Object.fromEntries(['working', 'attention', 'sre', 'inspecting', 'done'].map((kind) =>
    [kind, palette.getPropertyValue(`--overseer-${kind}`).trim()]))
  let observer, gl, shellModel, torusModel
  let frame = 0
  let rotation = [-0.2, 0]
  let zoom
  let disposed = false
  const directions = new Map()
  const onVisibility = () => document.hidden ? instance.noLoop() : instance.loop()

  const instance = new P5((p) => {
    function resize() {
      const width = Math.max(1, node.clientWidth)
      const height = Math.max(1, node.clientHeight)
      if (p.width !== width || p.height !== height) p.resizeCanvas(width, height, true)
      p.ortho(-width / 2, width / 2, -height / 2, height / 2, -10000, 10000)
    }

    function wireModel(points) {
      return p.buildGeometry(() => {
        p.noFill()
        p.stroke(255)
        p.beginShape(p.LINES)
        for (const point of points) p.vertex(...point)
        p.endShape()
      })
    }

    p.setup = () => {
      if (disposed) return
      try {
        p.pixelDensity(1)
        p.setAttributes({ preserveDrawingBuffer: false })
        p.createCanvas(Math.max(1, node.clientWidth), Math.max(1, node.clientHeight), p.WEBGL)
          .elt.setAttribute('aria-hidden', 'true')
        gl = p.drawingContext
      } catch {
        p.noLoop()
        onUnavailable()
        return
      }
      shellModel = wireModel(shells)
      torusModel = wireModel(torus)
      p.frameRate(30)
      resize()
      observer = new ResizeObserver(resize)
      observer.observe(node)
      if (document.hidden) p.noLoop()
      document.addEventListener('visibilitychange', onVisibility)
    }

    function drawCore(scale, pitch, yaw, active) {
      p.push()
      p.scale(scale * radius)
      p.rotateY(yaw)
      p.rotateX(pitch + (active ? 0.48 : 0))
      p.blendMode(p.ADD)
      p.noFill()
      gl.depthMask(false)
      for (const size of active ? [1, 0.63] : [1, 0.76, 0.51, 0.26]) {
        p.strokeWeight(active ? 1.1 : 0.8)
        p.stroke(...(active ? [255, 105, 110] : [114, 234, 255]), (active ? 60 : 43) * size)
        p.push()
        p.scale(size)
        p.model(active ? torusModel : shellModel)
        p.pop()
      }
      gl.depthMask(true)
      p.pop()
    }

    p.draw = () => {
      if (!gl || disposed) return
      const { tasks, inspecting, agentActive, cards, selected, returning } = scene.current
      const reduced = motion.matches
      if (zoom && zoom.key !== selected) zoom = undefined
      if (!zoom && !reduced) frame += Math.min(p.deltaTime, 70)
      if (!zoom && selected && !returning && directions.has(selected)) {
        const [x, y, z] = directions.get(selected)
        const [pitch, yaw] = rotation
        zoom = {
          key: selected, direction: [x, y, z], started: p.millis(), pitch, yaw,
          turnX: angleBetween(pitch, Math.atan2(y, z)),
          turnY: angleBetween(yaw, Math.atan2(-x, Math.hypot(y, z))),
        }
      }
      const clock = p.millis()
      const duration = 850
      let progress = 0
      if (zoom) {
        progress = reduced ? 1 : clamp((clock - zoom.started) / duration)
        if (returning) {
          zoom.returnAt ??= clock
          zoom.returnFrom ??= progress
          progress = reduced ? 0 : clamp(zoom.returnFrom - (clock - zoom.returnAt) / duration)
        }
      } else {
        rotation = [-0.2 + Math.sin(frame / 3200) * 0.04, Math.sin(frame / 2400) * 0.2]
      }
      const [pitch, yaw] = zoom
        ? [zoom.pitch + zoom.turnX * smooth(clamp(progress / 0.72)), zoom.yaw + zoom.turnY * smooth(clamp(progress / 0.72))]
        : rotation
      const scale = Math.min(p.width / 780, p.height / 550, 1.8)
      const sphereScale = scale * (1 + 2.3 * smooth(progress))
      const activeScale = agentActive && !reduced ? 1 + 0.07 * Math.sin(clock / 220) : 1
      p.background(2, 8, 6)
      drawCore(sphereScale * activeScale, pitch, yaw, agentActive)
      root.style.setProperty('--detail-opacity', smooth(clamp((progress - 0.64) / 0.36)))
      directions.clear()

      for (const [index, task] of tasks.entries()) {
        const bearing = turn * (index / tasks.length - 0.2)
        const depth = Math.sin(index * 2.4) * 0.29
        const direction = zoom?.key === task.key ? zoom.direction
          : [Math.cos(bearing) * Math.sqrt(1 - depth ** 2), Math.sin(bearing) * Math.sqrt(1 - depth ** 2), depth]
        directions.set(task.key, direction)
        const [x, y, z] = rotate(direction, pitch, yaw)
        const card = cards.get(task.key)
        if (!card) continue
        const isFocused = zoom?.key === task.key
        const growth = isFocused ? smooth(clamp((progress - 0.4) / 0.6)) : 0
        const { ink } = taskState(task, inspecting)
        const tipX = x * sphereScale * radius * 2.64
        const tipY = y * sphereScale * radius * 1.96
        const width = Math.max(52, Math.min(32 + 105 * scale, p.width * 0.25)) * (1 + z * 0.12)
        const height = Math.max(34, 43 * scale) * (1 + z * 0.12)
        const baseX = x * sphereScale * radius
        const baseY = y * sphereScale * radius
        const dx = tipX - baseX, dy = tipY - baseY
        const edge = Math.min(width / (2 * Math.max(Math.abs(dx), 0.001)), height / (2 * Math.max(Math.abs(dy), 0.001)))
        const fade = 1 - smooth(clamp(progress / (isFocused ? 0.7 : 0.34)))
        if (edge < 1 && fade > 0) {
          p.blendMode(p.ADD)
          const lineInk = p.color(inks[ink])
          const opacity = fade * (z < 0 ? 0.55 : 1)
          const endX = tipX - dx * edge, endY = tipY - dy * edge
          lineInk.setAlpha((ink === 'sre' ? 70 : 29) * opacity)
          p.stroke(lineInk)
          p.strokeWeight(ink === 'sre' ? 5 : 3)
          p.line(baseX, baseY, endX, endY)
          lineInk.setAlpha(205 * opacity)
          p.stroke(lineInk)
          p.strokeWeight(1.15)
          p.line(baseX, baseY, endX, endY)
        }
        const px = p.width / 2 + tipX
        const py = p.height / 2 + tipY
        card.style.setProperty('--card-x', `${p.lerp(px, p.width / 2, growth)}px`)
        card.style.setProperty('--card-y', `${p.lerp(py, 41, growth)}px`)
        card.style.setProperty('--card-width', `${p.lerp(width, 166, growth)}px`)
        card.style.setProperty('--card-height', `${height}px`)
        card.style.opacity = isFocused ? 1 : fade
        card.style.visibility = !isFocused && fade === 0 ? 'hidden' : 'visible'
        card.style.zIndex = isFocused ? 4 : z > 0 ? 2 : 1
      }

      if (returning && progress === 0) {
        zoom = undefined
        onReturn()
      }
    }
  }, node)

  return () => {
    disposed = true
    observer?.disconnect()
    document.removeEventListener('visibilitychange', onVisibility)
    if (shellModel) instance.freeGeometry(shellModel)
    if (torusModel) instance.freeGeometry(torusModel)
    instance.remove()
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
    root.style.removeProperty('--detail-opacity')
  }
}
