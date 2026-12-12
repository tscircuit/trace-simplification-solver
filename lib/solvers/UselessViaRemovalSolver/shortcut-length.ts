import type { HighDensityRoute } from "../../types/high-density-types"
import { getVectorLength } from "../../utils/getVectorLength"

export const DEFAULT_MAX_SHORTCUT_ADDED_LENGTH = 4

export function getPathLength(points: HighDensityRoute["route"]): number {
  let length = 0
  for (let index = 1; index < points.length; index++) {
    length += getVectorLength(
      points[index].x - points[index - 1].x,
      points[index].y - points[index - 1].y,
    )
  }
  return length
}
