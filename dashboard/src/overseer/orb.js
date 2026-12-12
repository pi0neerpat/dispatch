import { taskState } from './taskState.js'

const radius = 118
const turn = Math.PI * 2
const coneHalfAngle = Math.PI / 4 * 0.8 * 0.82
const occludedOpacity = 0.42
const detailTransitionMs = 1600 / 1.5
const requiresAttention = (ink) => ink === 'attention' || ink === 'approval'
const coreStates = [
  { color: [114, 234, 255], radii: [1, 0.76, 0.51, 0.26] },
  { color: [84, 196, 255], radii: [1, 0.79, 0.60, 0.43, 0.28], glow: true },
  { color: [117, 245, 237], radii: [1, 0.73, 0.46], offset: true },
  { color: [118, 237, 255], radii: [1, 0.74, 0.49, 0.24], pulse: true },
  { color: [171, 244, 255], radii: [1, 0.67, 0.39], icy: true },
]
const disturbances = [
  { kind: 'breeze', duration: [1300, 2400], amplitude: [6, 10] },
  { kind: 'poke', duration: [650, 1000], amplitude: [18, 28] },
  { kind: 'zap', duration: [300, 500], amplitude: [24, 34] },
]
const clamp = (n) => Math.max(0, Math.min(1, n))
const smooth = (n) => n * n * (3 - 2 * n)
const easeBetween = (n, from, to) => smooth(clamp((n - from) / (to - from)))
const angleBetween = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from))

function rotate([x, y, z], pitch, yaw) {
  const vertical = y * Math.cos(pitch) - z * Math.sin(pitch)
  const depth = y * Math.sin(pitch) + z * Math.cos(pitch)
  return [x * Math.cos(yaw) + depth * Math.sin(yaw), vertical, depth * Math.cos(yaw) - x * Math.sin(yaw)]
}

function wireGrid(point, rings, ribs, ringSteps = 32) {
  const lines = []
  const add = (at, steps) => {
    for (let i = 0; i < steps; i++) lines.push(at(turn * i / steps), at(turn * (i + 1) / steps))
  }
  for (const ring of rings) add((azimuth) => point(azimuth, ring), ringSteps)
  for (const rib of ribs) add((angle) => point(rib, angle), 32)
  return lines
}

const angles = (count) => Array.from({ length: count }, (_, i) => turn * i / count)
const sphereGrid = (latitudes, meridians) => wireGrid(
  (t, a) => [Math.cos(a) * Math.cos(t), Math.sin(a), Math.cos(a) * Math.sin(t)],
  angles(latitudes * 2).slice(1).map((a) => a / 2 - Math.PI / 2),
  angles(meridians * 2).slice(0, meridians), 48,
)
const shells = sphereGrid(6, 9)
const icyShells = sphereGrid(11, 5)
const torus = wireGrid((t, a) => {
  const span = 0.71 + 0.29 * Math.cos(a)
  return [span * Math.cos(t), 0.45 * Math.sin(a), span * Math.sin(t)]
}, angles(16), angles(16))

function surfaceRadius([x, y, z], event, now) {
  if (!event) return radius
  const progress = clamp((now - event.startedAt) / (event.endsAt - event.startedAt))
  const envelope = event.amplitude * Math.sin(Math.PI * progress)
  const alignment = Math.max(0, x * event.direction.x + y * event.direction.y + z * event.direction.z)
  if (event.kind === 'breeze') return radius + envelope * (0.2 + alignment * 0.8)
  if (event.kind === 'poke') return radius + envelope * Math.max(0, (alignment - 0.72) / 0.28) ** 3
  return radius + envelope * Math.sin(progress * Math.PI * 5) * alignment ** 2
}

export function mountOrb(P5, node, scene, onReturn, onUnavailable) {
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  const root = node.parentElement
  const palette = getComputedStyle(root)
  const inks = Object.fromEntries(['working', 'attention', 'approval', 'sre', 'inspecting', 'done'].map((kind) =>
    [kind, palette.getPropertyValue(`--overseer-${kind}`).trim()]))
  let observer, gl
  let sceneTime = 0
  let coreTime = 0
  let attentionBlend = 0
  let disturbance, nextEventAt
  let lastFrameAt
  let rotation = [-0.2, 0]
  let zoom
  let coveredFrame
  let disposed = false
  let rods = new Map()
  const onVisibility = () => {
    lastFrameAt = undefined
    if (document.hidden) instance.noLoop()
    else instance.loop()
  }

  const instance = new P5((p) => {
    function resize() {
      const width = Math.max(1, node.clientWidth)
      const height = Math.max(1, node.clientHeight)
      if (p.width !== width || p.height !== height) p.resizeCanvas(width, height, true)
      p.ortho(-width / 2, width / 2, -height / 2, height / 2, -10000, 10000)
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
      nextEventAt = p.random(3000, 15000)
      p.frameRate(30)
      resize()
      observer = new ResizeObserver(resize)
      observer.observe(node)
      if (document.hidden) p.noLoop()
      document.addEventListener('visibilitychange', onVisibility)
    }

    function updateDisturbance() {
      if (disturbance && sceneTime >= disturbance.endsAt) disturbance = undefined
      if (disturbance || sceneTime < nextEventAt) return
      const { kind, duration, amplitude } = p.random(disturbances)
      disturbance = {
        kind, direction: P5.Vector.random3D(), startedAt: sceneTime,
        endsAt: sceneTime + p.random(...duration), amplitude: p.random(...amplitude),
      }
      nextEventAt = sceneTime + p.random(3000, 15000)
    }

    function drawWire(points, event) {
      p.beginShape(p.LINES)
      for (const point of points) {
        const [x, y, z] = point
        const distance = surfaceRadius(point, event, sceneTime) / radius
        p.vertex(x * distance, y * distance, z * distance)
      }
      p.endShape()
    }

    function drawCoreState(state, opacity, event, violet = false) {
      if (!opacity) return
      p.strokeWeight(0.8)
      for (const [index, size] of state.radii.entries()) {
        const pulse = state.pulse && index > 0 ? 1 + 0.045 * Math.sin(coreTime * 0.00112 - index) : 1
        const rgb = violet && index >= 2 ? [179, 160, 255] : state.color
        const intensity = state.glow ? 60 * size + 9 * index : 82 * size
        p.stroke(...rgb, opacity * intensity * (state.icy ? 0.72 : 1))
        p.push()
        p.scale(size * pulse)
        if (state.offset && index > 0) {
          p.rotateX(index * 0.28)
          p.rotateY(index * 0.25)
        }
        drawWire(state.icy ? icyShells : shells, event)
        p.pop()
      }
    }

    function drawCore(scale, pitch, yaw, active, event, reduced) {
      p.push()
      p.scale(scale * radius)
      p.rotateY(yaw)
      p.rotateX(pitch + (active ? 0.48 : 0))
      p.noFill()
      gl.disable(gl.DEPTH_TEST)
      if (active) {
        p.strokeWeight(1.1)
        p.stroke(255, 72, 82, 34)
        drawWire(shells)
        p.scale(0.9 * (reduced ? 1 : 1 + 0.07 * Math.sin(sceneTime / 220)))
        p.stroke(255, 105, 110, 60)
        drawWire(torus)
        p.scale(0.63)
        p.stroke(255, 105, 110, 38)
        drawWire(torus)
      } else {
        const blend = smooth(attentionBlend)
        const phase = coreTime / 8000
        const index = Math.floor(phase) % coreStates.length
        const transition = easeBetween(phase % 1, 0.625, 1)
        drawCoreState(coreStates[0], blend, event, true)
        drawCoreState(coreStates[index], (1 - blend) * (1 - transition), event)
        drawCoreState(coreStates[(index + 1) % coreStates.length], (1 - blend) * transition, event)
      }
      gl.enable(gl.DEPTH_TEST)
      p.pop()
    }

    function drawLeadOcclusionDepth(scale) {
      // Only the near sphere surface classifies leads, independent of the painted core.
      p.push()
      p.noStroke()
      p.fill(255)
      gl.clear(gl.DEPTH_BUFFER_BIT)
      gl.colorMask(false, false, false, false)
      gl.enable(gl.CULL_FACE)
      gl.cullFace(gl.FRONT)
      p.sphere(radius * scale, 32, 24)
      gl.cullFace(gl.BACK)
      gl.disable(gl.CULL_FACE)
      gl.colorMask(true, true, true, true)
      p.pop()
    }

    function drawLeads(leads, opacity) {
      for (const [weight, glow] of [[3, 'standard'], [5, 'sre'], [1.15, null]]) {
        p.strokeWeight(weight)
        p.beginShape(p.LINES)
        for (const { ink, fade, base, end } of leads) {
          if (glow && (ink === 'sre') !== (glow === 'sre')) continue
          const color = p.color(inks[ink])
          color.setAlpha(fade * opacity * (glow === 'sre' ? 70 : glow ? 38 : 205))
          p.stroke(color)
          p.vertex(...base)
          p.vertex(...end)
        }
        p.endShape()
      }
    }

    p.draw = () => {
      if (!gl || disposed) return
      const { tasks, inspecting, agentActive, cards, selected, returning } = scene.current
      const reduced = motion.matches
      const workflows = tasks.map((task) => ({ key: task.key, ink: taskState(task, inspecting).ink }))
      const hasAttention = workflows.some(({ ink }) => requiresAttention(ink))
      const clock = p.millis()
      const delta = clock - (lastFrameAt ?? clock)
      lastFrameAt = clock
      if (zoom && zoom.key !== selected) zoom = undefined
      if (!zoom && selected && !returning && rods.has(selected)) {
        const direction = rods.get(selected).direction
        const [x, y, z] = direction
        const [pitch, yaw] = rotation
        zoom = {
          key: selected, direction, started: clock, pitch, yaw,
          turnX: angleBetween(pitch, Math.atan2(y, z)),
          turnY: angleBetween(yaw, Math.atan2(-x, Math.hypot(y, z))),
        }
      }

      const blendTowards = (blend, target) => reduced ? Number(target)
        : zoom ? blend : clamp(blend + (target ? delta : -delta) / 650)
      attentionBlend = blendTowards(attentionBlend, hasAttention)
      let progress = 0
      if (zoom) {
        progress = reduced ? 1 : clamp((clock - zoom.started) / detailTransitionMs)
        if (returning) {
          zoom.returnAt ??= clock
          zoom.returnFrom ??= progress
          progress = reduced ? 0 : clamp(zoom.returnFrom - (clock - zoom.returnAt) / detailTransitionMs)
        }
      } else if (reduced) {
        rotation = [-0.2, 0]
      } else {
        sceneTime += delta
        const sceneFrame = sceneTime * 60 / 1000
        rotation = [-0.2 + Math.sin(sceneFrame * 0.0005) * 0.04, sceneFrame * 0.0011]
        if (!hasAttention && !agentActive) coreTime += delta
        updateDisturbance()
      }

      // Keep the final card geometry ready for return without redrawing behind the opaque detail page.
      const covered = progress === 1 && !returning ? `${selected}/${p.width}/${p.height}` : null
      if (covered && covered === coveredFrame) return
      coveredFrame = covered

      const event = reduced ? undefined : disturbance
      const turnProgress = easeBetween(progress, 0, 0.68)
      const [pitch, yaw] = zoom
        ? [zoom.pitch + zoom.turnX * turnProgress, zoom.yaw + zoom.turnY * turnProgress]
        : rotation
      const scale = Math.min(p.width / 780, p.height / 550, 1.8)
      const sphereScale = scale * (1 + 3 * smooth(progress))
      const blink = easeBetween(progress, 0, 0.035) * (1 - easeBetween(progress, 0.035, 0.085))
      const visibility = (1 - 0.88 * blink) * (1 - easeBetween(progress, 0.085, 0.32))
      const expansion = easeBetween(progress, 0.53, 1)
      if (!covered) {
        p.background(2, 8, 6)
        p.blendMode(p.ADD)
        drawCore(sphereScale, pitch, yaw, agentActive, event, reduced)
      }
      root.style.setProperty('--detail-opacity', easeBetween(progress, 0.72, 1))

      const leads = []
      const nextRods = new Map()
      const screenRadius = sphereScale * radius
      const expandedSize = Math.max(p.width, p.height) + 4
      for (const [index, { key, ink }] of workflows.entries()) {
        const bearing = turn * (index / workflows.length - 0.2)
        const depth = Math.sin(index * 2.4) * 0.29
        const span = Math.sqrt(1 - depth ** 2)
        let direction = [Math.cos(bearing) * span, Math.sin(bearing) * span, depth]
        const blend = blendTowards(rods.get(key)?.blend ?? 0, requiresAttention(ink))
        const isFocused = zoom?.key === key
        if (isFocused) direction = zoom.direction
        else if (blend > 0) {
          const azimuth = bearing + (reduced ? 0 : sceneTime * 0.000045)
          const cone = [Math.cos(azimuth) * Math.sin(coneHalfAngle), Math.sin(azimuth) * Math.sin(coneHalfAngle), Math.cos(coneHalfAngle)]
          const localCone = rotate(rotate(cone, 0, -yaw), -pitch, 0)
          direction = p.createVector(...direction).slerp(p.createVector(...localCone), smooth(blend)).array()
        }
        nextRods.set(key, { direction, blend })
        const card = cards.get(key)
        if (!card) continue

        const surface = surfaceRadius(direction, event, sceneTime)
        const leadLength = radius / Math.hypot(Math.cos(bearing) / 1.64, Math.sin(bearing) / 0.96)
        const [x, y, z] = rotate(direction, pitch, yaw)
        const base = [x, y, z].map((n) => n * surface * sphereScale)
        const tip = [x, y, z].map((n) => n * (surface + leadLength) * sphereScale)
        const [tipX, tipY, tipZ] = tip
        const width = Math.max(52, Math.min(32 + 105 * scale, p.width * 0.25)) * (1 + z * 0.12)
        const height = Math.max(34, 43 * scale) * (1 + z * 0.12)
        const edge = Math.min(width / (2 * Math.max(Math.abs(tipX - base[0]), 0.001)),
          height / (2 * Math.max(Math.abs(tipY - base[1]), 0.001)))
        const fade = isFocused ? 1 - expansion : visibility
        if (edge < 1 && fade > 0) {
          leads.push({ ink, fade, base, end: tip.map((n, i) => p.lerp(n, base[i], edge)) })
        }

        const growth = isFocused ? expansion : 0
        const cardWidth = p.lerp(width, expandedSize, growth)
        const cardHeight = p.lerp(height, expandedSize, growth)
        const cardX = tipX * (1 - growth)
        const cardY = tipY * (1 - growth)
        const maskRadius = Math.sqrt(Math.max(0, screenRadius ** 2 - Math.max(0, tipZ) ** 2))
        card.style.setProperty('--card-x', `${p.width / 2 + cardX}px`)
        card.style.setProperty('--card-y', `${p.height / 2 + cardY}px`)
        card.style.setProperty('--card-width', `${cardWidth}px`)
        card.style.setProperty('--card-height', `${cardHeight}px`)
        card.style.setProperty('--card-label-opacity', 1 - growth)
        card.style.maskImage = maskRadius > 0 && growth < 1
          ? `radial-gradient(circle ${maskRadius}px at ${cardWidth / 2 - cardX}px ${cardHeight / 2 - cardY}px, rgb(0 0 0 / ${p.lerp(occludedOpacity, 1, growth)}) 100%, black 100%)`
          : ''
        card.style.opacity = isFocused ? 1 : fade
        card.style.visibility = !isFocused && fade === 0 ? 'hidden' : 'visible'
        card.style.zIndex = isFocused ? 2 : z > 0 ? 1 : 0
      }
      rods = nextRods

      if (leads.length) {
        drawLeadOcclusionDepth(sphereScale)
        gl.depthMask(false)
        gl.depthFunc(gl.GREATER)
        drawLeads(leads, occludedOpacity)
        gl.depthMask(true)
        gl.depthFunc(gl.LEQUAL)
        drawLeads(leads, 1)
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
    instance.remove()
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
    root.style.removeProperty('--detail-opacity')
  }
}
