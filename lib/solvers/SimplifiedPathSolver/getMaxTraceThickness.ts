import type { HighDensityIntraNodeRoute } from "../../types/high-density-types"

export function getMaxTraceThickness(
  routes: HighDensityIntraNodeRoute[],
): number {
  let max = 0
  for (const route of routes) {
    max = Math.max(max, route.traceThickness)
    for (const point of route.route) {
      max = Math.max(max, point.traceThickness ?? route.traceThickness)
    }
  }
  return max
}
