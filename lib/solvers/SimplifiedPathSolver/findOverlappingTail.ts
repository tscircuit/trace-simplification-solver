import {
  pointToBoxDistance,
  segmentToBoxMinDistance,
} from "@tscircuit/math-utils"
import type { HighDensityRoute } from "../../types/high-density-types"
import type { Obstacle } from "../../types"

export type OverlappingTail = {
  route: HighDensityRoute
  start: number
  points: HighDensityRoute["route"]
  overlap: number
  length: number
}

export const findOverlappingTail = (
  route: HighDensityRoute,
  pads: Obstacle[],
): OverlappingTail | null => {
  if (!pads.length || route.jumpers?.length || route.route.length < 3)
    return null
  const end = route.route.at(-1)!
  const start = route.route.findLastIndex((p) => p.z !== end.z) + 1
  const points = route.route.slice(start)

  if (
    points.length < 3 ||
    points.some(
      (p, i) =>
        p.insideJumperPad ||
        p.toNextSegmentType ||
        p.toNextSegmentCircuitJsonMetadata ||
        (p.pcb_port_id && i > 0 && i < points.length - 1) ||
        (p.traceThickness !== undefined &&
          p.traceThickness !== route.traceThickness),
    )
  )
    return null
  const radius = route.traceThickness / 2
  let overlap = -1
  for (const pad of pads) {
    if (!pad.__zLayers?.includes(end.z)) continue
    if (
      pointToBoxDistance(end, pad) < radius ||
      pointToBoxDistance(points[0], pad) < radius
    )
      return null
    if (overlap >= 0) continue
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i]
      const b = points[i + 1]
      if (
        Math.max(a.x, b.x) < pad.center.x - pad.width / 2 - radius ||
        Math.min(a.x, b.x) > pad.center.x + pad.width / 2 + radius ||
        Math.max(a.y, b.y) < pad.center.y - pad.height / 2 - radius ||
        Math.min(a.y, b.y) > pad.center.y + pad.height / 2 + radius
      )
        continue
      if (segmentToBoxMinDistance(a, b, pad) < radius) {
        overlap = i
        break
      }
    }
  }
  if (overlap < 0) return null
  const length = points
    .slice(1)
    .reduce(
      (sum, p, i) => sum + Math.hypot(p.x - points[i].x, p.y - points[i].y),
      0,
    )
  return { route, start, points, overlap, length }
}
