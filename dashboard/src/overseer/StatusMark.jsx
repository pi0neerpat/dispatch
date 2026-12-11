import { useEffect, useRef } from 'react'
import P5 from 'p5'
import { drawStatus } from './statusGlyph.js'

export default function StatusMark({ ink, state, compact = false, decorative = false }) {
  const host = useRef(null)
  useEffect(() => {
    const element = host.current
    const dimension = compact ? 22 : 40
    const sketch = new P5((p) => {
      p.setup = () => {
        p.createCanvas(dimension, dimension)
        p.noLoop()
      }
      p.draw = () => drawStatus(p, state, dimension / 2, dimension / 2, compact ? 14 : 20)
    }, element)
    return () => sketch.remove()
  }, [state, compact])
  return <span className={compact ? 'cockpit-small-mark' : 'overseer-status-mark'} data-ink={ink}
    role={decorative ? undefined : 'img'} aria-label={decorative ? undefined : state} aria-hidden={decorative || undefined}>
    <span ref={host} aria-hidden="true" />
  </span>
}
