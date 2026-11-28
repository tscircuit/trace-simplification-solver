import {
  doSegmentsIntersect,
  getSegmentIntersection,
  pointToSegmentDistance,
} from "@tscircuit/math-utils"
import { minimumDistanceBetweenSegments } from "./minimumDistanceBetweenSegments"

export type PolygonPoint = { x: number; y: number }

const EPSILON = 1e-6

const isPointOnSegment = (
  point: PolygonPoint,
  start: PolygonPoint,
  end: PolygonPoint,
) => pointToSegmentDistance(point, start, end) <= EPSILON

const arePointsClose = (a: PolygonPoint, b: PolygonPoint) =>
  Math.abs(a.x - b.x) <= EPSILON && Math.abs(a.y - b.y) <= EPSILON

export const isPointInOrOnPolygon = (
  point: PolygonPoint,
  polygon: PolygonPoint[],
) => {
  if (!polygon || polygon.length < 3) {
    return false
  }

  // Treat points on the boundary as inside the polygon
  for (let i = 0; i < polygon.length; i++) {
    const start = polygon[i]
    const end = polygon[(i + 1) % polygon.length]
    if (isPointOnSegment(point, start, end)) {
      return true
    }
  }

  let inside = false

  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const pi = polygon[i]
    const pj = polygon[j]

    const intersect =
      pi.y > point.y !== pj.y > point.y &&
      point.x < ((pj.x - pi.x) * (point.y - pi.y)) / (pj.y - pi.y) + pi.x

    if (intersect) {
      inside = !inside
    }
  }

  return inside
}

export const doesSegmentCrossPolygonBoundary = ({
  start,
  end,
  polygon,
  margin = 0.2,
}: {
  start: PolygonPoint
  end: PolygonPoint
  polygon: PolygonPoint[]
  margin?: number
}) => {
  if (!polygon || polygon.length < 3) {
    return false
  }

  const startInside = isPointInOrOnPolygon(start, polygon)
  const endInside = isPointInOrOnPolygon(end, polygon)

  if (!startInside || !endInside) {
    return true
  }

  const boundaryIntersections: PolygonPoint[] = []

  for (let i = 0; i < polygon.length; i++) {
    const edgeStart = polygon[i]
    const edgeEnd = polygon[(i + 1) % polygon.length]
    if (!edgeStart || !edgeEnd) continue

    const startOnEdge = isPointOnSegment(start, edgeStart, edgeEnd)
    const endOnEdge = isPointOnSegment(end, edgeStart, edgeEnd)

    if (startOnEdge && endOnEdge) {
      // Moving along the outline edge is permitted
      continue
    }

    if (!doSegmentsIntersect(start, end, edgeStart, edgeEnd)) {
      if (!startOnEdge && !endOnEdge) {
        const distanceToEdge = minimumDistanceBetweenSegments(
          start,
          end,
          edgeStart,
          edgeEnd,
        )

        if (distanceToEdge < margin - EPSILON) {
          return true
        }
      }

      continue
    }

    const intersection = getSegmentIntersection(start, end, edgeStart, edgeEnd)

    if (
      intersection &&
      (arePointsClose(intersection, start) || arePointsClose(intersection, end))
    ) {
      boundaryIntersections.push(intersection)
      continue
    }

    return true
  }

  const dx = end.x - start.x
  const dy = end.y - start.y
  const lengthSquared = dx * dx + dy * dy
  if (lengthSquared > EPSILON * EPSILON) {
    const splitParameters = [0, 1]
    for (const vertex of polygon) {
      if (isPointOnSegment(vertex, start, end)) {
        const t =
          ((vertex.x - start.x) * dx + (vertex.y - start.y) * dy) /
          lengthSquared
        if (t > EPSILON && t < 1 - EPSILON) splitParameters.push(t)
      }
    }
    for (const intersection of boundaryIntersections) {
      const t =
        ((intersection.x - start.x) * dx + (intersection.y - start.y) * dy) /
        lengthSquared
      if (t > EPSILON && t < 1 - EPSILON) splitParameters.push(t)
    }
    splitParameters.sort((a, b) => a - b)
    for (let index = 1; index < splitParameters.length; index++) {
      const prevT = splitParameters[index - 1] ?? 0
      const nextT = splitParameters[index] ?? 1
      if (nextT - prevT <= EPSILON) continue
      const midT = (prevT + nextT) / 2
      if (
        !isPointInOrOnPolygon(
          { x: start.x + dx * midT, y: start.y + dy * midT },
          polygon,
        )
      ) {
        return true
      }
    }
  }

  return false
}
