import {
  getBoundFromCenteredRect,
  getBoundsFromPoints,
} from "@tscircuit/math-utils"
import { applyToPoints, rotateDEG } from "transformation-matrix"
import type { Obstacle } from "../types"

// The spatial indexes and segment tests use axis-aligned boxes. Enclose the
// rotated copper in board coordinates without changing the source pad.
export const getClearanceObstacle = (obstacle: Obstacle): Obstacle => {
  const { ccwRotationDegrees, center } = obstacle
  if (!ccwRotationDegrees || obstacle.shape === "circle") return obstacle

  const { minX, minY, maxX, maxY } = getBoundFromCenteredRect(obstacle)
  const corners = applyToPoints(
    rotateDEG(ccwRotationDegrees, center.x, center.y),
    [
      { x: minX, y: minY },
      { x: maxX, y: minY },
      { x: maxX, y: maxY },
      { x: minX, y: maxY },
    ],
  )
  const bounds = getBoundsFromPoints(corners)!
  return {
    ...obstacle,
    ccwRotationDegrees: 0,
    width: bounds.maxX - bounds.minX,
    height: bounds.maxY - bounds.minY,
  }
}
