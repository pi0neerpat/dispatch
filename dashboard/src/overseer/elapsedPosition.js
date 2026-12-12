export function elapsedPosition(seconds, total, left, right) {
  return left + (right - left) * Math.max(0, Math.min(1, seconds / total))
}
