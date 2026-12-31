import { segmentToBoxMinDistance } from "@tscircuit/math-utils"
import type { HighDensityRoute, Obstacle } from "../../index"

export const getTracePadGap = (
  { route, traceThickness }: HighDensityRoute,
  pad: Obstacle,
): number =>
  Math.min(
    ...route
      .slice(1)
      .map(
        (p, i) =>
          segmentToBoxMinDistance(route[i], p, pad) - traceThickness / 2,
      ),
  )
