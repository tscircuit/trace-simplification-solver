import type { HighDensityRoute } from "../../types/high-density-types"

// A transition may include duplicate anchors on either side of the via.
// Test and move exactly the same contiguous runs of coincident points.
export const getViaPointIndexes = (
  { route }: HighDensityRoute,
  via: HighDensityRoute["vias"][number],
): Set<number> => {
  const indexes = new Set<number>()
  for (let i = 0; i < route.length; i++) {
    if (route[i].x !== via.x || route[i].y !== via.y) continue
    const start = i
    let changesLayer = false
    while (route[i + 1]?.x === via.x && route[i + 1].y === via.y) {
      if (route[i + 1].z !== route[i].z) changesLayer = true
      i++
    }
    if (changesLayer) {
      for (let index = start; index <= i; index++) indexes.add(index)
    }
  }
  return indexes
}
