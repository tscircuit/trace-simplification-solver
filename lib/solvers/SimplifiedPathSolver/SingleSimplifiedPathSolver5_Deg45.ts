import { getMaxTraceThickness } from "./getMaxTraceThickness"
export { getMaxTraceThickness } from "./getMaxTraceThickness"
import {
  doSegmentsIntersect,
  pointToSegmentDistance,
} from "@tscircuit/math-utils"
import {
  HighDensityIntraNodeRoute,
  Jumper,
} from "../../types/high-density-types"
import { BaseSolver } from "../BaseSolver"
import { Obstacle } from "../../types"
import { GraphicsObject } from "graphics-debug"
import { SingleSimplifiedPathSolver } from "./SingleSimplifiedPathSolver"
import { calculate45DegreePaths } from "../../utils/calculate45DegreePaths"
import { minimumDistanceBetweenSegments } from "../../utils/minimumDistanceBetweenSegments"
import { SegmentTree } from "../../data-structures/SegmentTree"
import {
  segmentToBoxMinDistance,
  computeGapBetweenBoxes,
  segmentToBoundsMinDistance,
} from "@tscircuit/math-utils"
import { doesSegmentCrossPolygonBoundary } from "../../utils/polygonContainment"
import { JUMPER_DIMENSIONS } from "../../utils/jumperSizes"
import type { PathSimplificationGeometryIndex } from "../../data-structures/PathSimplificationGeometryIndex"

interface Point {
  x: number
  y: number
  z: number
}

type RoutePoint = HighDensityIntraNodeRoute["route"][number]

export function formsRightAngle(
  previous: Point,
  corner: Point,
  next: Point,
): boolean {
  if (previous.z !== corner.z || next.z !== corner.z) return false
  const dx = previous.x - corner.x
  const dy = previous.y - corner.y
  const ex = next.x - corner.x
  const ey = next.y - corner.y
  const scale = Math.hypot(dx, dy) * Math.hypot(ex, ey)
  return scale > 0 && Math.abs(dx * ex + dy * ey) <= 1e-6 * scale
}

interface PathSegment {
  start: Point
  end: Point
  length: number
  startDistance: number
  endDistance: number
}

export class SingleSimplifiedPathSolver5 extends SingleSimplifiedPathSolver {
  private pathSegments: PathSegment[] = []
  private totalPathLength: number = 0
  private headDistanceAlongPath: number = 0
  private tailDistanceAlongPath: number = 0
  private minStepSize: number = 0.25 // Default step size, can be adjusted
  private lastValidPath: Point[] | null = null // Store the current valid path
  private lastValidPathHeadDistance: number = 0

  /** Amount the step size is reduced when the step isn't possible */
  STEP_SIZE_REDUCTION_FACTOR = 0.25
  maxStepSize = 4
  currentStepSize = this.maxStepSize
  lastHeadMoveDistance = 0

  cachedValidPathSegments: Set<string>

  private readonly sameNetRoutes: HighDensityIntraNodeRoute[] = []
  filteredObstacles: Obstacle[] = []
  filteredObstaclePathSegments: Array<[Point, Point]> = []
  traceThicknessByObstacleSegmentId = new Map<string, number>()
  filteredVias: Array<{ x: number; y: number; diameter: number }> = []
  filteredJumperPads: Array<{
    center: { x: number; y: number }
    width: number
    height: number
    connectionName: string
  }> = []

  /** Indices in inputRoute.route that correspond to jumper pad points (must be preserved) */
  jumperPadPointIndices: Set<number> = new Set()

  segmentTree!: SegmentTree

  OBSTACLE_MARGIN: number
  private readonly holeCenterlineClearance: number
  private readonly isFinalPass: boolean
  private readonly isCoarsePass: boolean
  readonly shortcutJoins: Point[] = []
  TRACE_THICKNESS = 0.15
  private useTraceWidthAwareClearance = false
  private clearanceTraceThickness = this.TRACE_THICKNESS

  TAIL_JUMP_RATIO: number = 0.8

  private isSameNetRoute(otherRoute: HighDensityIntraNodeRoute): boolean {
    const inputRouteIds = [
      this.inputRoute.connectionName,
      this.inputRoute.rootConnectionName,
    ].filter((id): id is string => id !== undefined)
    const otherRouteIds = [
      otherRoute.connectionName,
      otherRoute.rootConnectionName,
    ].filter((id): id is string => id !== undefined)

    return inputRouteIds.some((inputRouteId) =>
      otherRouteIds.some(
        (otherRouteId) =>
          inputRouteId === otherRouteId ||
          this.connMap.areIdsConnected(inputRouteId, otherRouteId),
      ),
    )
  }

  constructor(
    params: ConstructorParameters<typeof SingleSimplifiedPathSolver>[0] & {
      minTraceToHoleEdgeClearance?: number
      clearance?: number
      isFinalPass?: boolean
      isCoarsePass?: boolean
      useTraceWidthAwareClearance?: boolean
      geometryQuery?: {
        index: PathSimplificationGeometryIndex
        routeIndex: number
        maxTraceThickness?: number
      }
    },
  ) {
    super(params)

    this.OBSTACLE_MARGIN = params.clearance ?? 0.1
    this.isFinalPass = params.isFinalPass ?? true
    this.isCoarsePass = params.isCoarsePass ?? false
    this.cachedValidPathSegments = new Set()
    this.useTraceWidthAwareClearance =
      params.useTraceWidthAwareClearance ?? false
    this.clearanceTraceThickness = this.useTraceWidthAwareClearance
      ? this.inputRoute.traceThickness
      : this.TRACE_THICKNESS

    this.holeCenterlineClearance =
      params.minTraceToHoleEdgeClearance === undefined
        ? this.OBSTACLE_MARGIN + this.clearanceTraceThickness / 2
        : params.minTraceToHoleEdgeClearance +
          this.inputRoute.traceThickness / 2

    // Handle empty or single-point routes
    if (this.inputRoute.route.length <= 1) {
      this.newRoute = [...this.inputRoute.route]
      this.solved = true
      return
    }

    const bounds = this.inputRoute.route.reduce(
      (acc, point) => {
        acc.minX = Math.min(acc.minX, point.x)
        acc.maxX = Math.max(acc.maxX, point.x)
        acc.minY = Math.min(acc.minY, point.y)
        acc.maxY = Math.max(acc.maxY, point.y)
        return acc
      },
      { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity },
    )
    const maximumOtherTraceThickness = this.useTraceWidthAwareClearance
      ? (params.geometryQuery?.maxTraceThickness ??
        getMaxTraceThickness(this.otherHdRoutes))
      : this.TRACE_THICKNESS
    const routeSegmentMargin = this.useTraceWidthAwareClearance
      ? this.OBSTACLE_MARGIN +
        this.clearanceTraceThickness / 2 +
        maximumOtherTraceThickness / 2
      : this.OBSTACLE_MARGIN + this.TRACE_THICKNESS
    const boundsBox = {
      center: {
        x: (bounds.minX + bounds.maxX) / 2,
        y: (bounds.minY + bounds.maxY) / 2,
      },
      width: bounds.maxX - bounds.minX,
      height: bounds.maxY - bounds.minY,
    }

    const copperObstacleMargin =
      this.OBSTACLE_MARGIN + this.clearanceTraceThickness / 2
    const obstacleMargin = Math.max(
      this.holeCenterlineClearance,
      copperObstacleMargin,
    )
    const candidateObstacles = params.geometryQuery
      ? params.geometryQuery.index.getCandidateObstacles(
          {
            minX: boundsBox.center.x - boundsBox.width / 2,
            minY: boundsBox.center.y - boundsBox.height / 2,
            maxX: boundsBox.center.x + boundsBox.width / 2,
            maxY: boundsBox.center.y + boundsBox.height / 2,
          },
          obstacleMargin,
        )
      : this.obstacles
    const candidateRoutes = params.geometryQuery
      ? params.geometryQuery.index.getCandidateRoutes(
          bounds,
          Math.max(routeSegmentMargin, obstacleMargin),
          params.geometryQuery.routeIndex,
        )
      : this.otherHdRoutes

    this.filteredObstacles = candidateObstacles
      .filter(
        (obstacle) =>
          !obstacle.connectedTo.some((id) =>
            this.connMap.areIdsConnected(this.inputRoute.connectionName, id),
          ),
      )
      .filter((obstacle) => {
        if (
          obstacle.connectedTo.some((obsId) =>
            this.connMap.areIdsConnected(this.inputRoute.connectionName, obsId),
          )
        ) {
          return false
        }

        const distance = computeGapBetweenBoxes(boundsBox, obstacle)

        if (
          distance <
          (obstacle.isNonPlatedHole
            ? this.holeCenterlineClearance
            : copperObstacleMargin)
        ) {
          return true
        }

        return false
      })

    this.filteredObstaclePathSegments = candidateRoutes.flatMap((hdRoute) => {
      if (this.isSameNetRoute(hdRoute)) {
        this.sameNetRoutes.push(hdRoute)
        return []
      }

      const route = hdRoute.route
      const segments: Array<[Point, Point]> = []
      for (let i = 0; i < route.length - 1; i++) {
        const start = route[i]
        const end = route[i + 1]

        if (
          segmentToBoundsMinDistance(start, end, bounds) <= routeSegmentMargin
        ) {
          segments.push([start, end])
          const segmentId = `${start.x}-${start.y}-${start.z}-${end.x}-${end.y}-${end.z}`
          if (this.useTraceWidthAwareClearance) {
            const segmentTraceThickness = Math.max(
              start.traceThickness ?? hdRoute.traceThickness,
              end.traceThickness ?? hdRoute.traceThickness,
            )
            this.traceThicknessByObstacleSegmentId.set(
              segmentId,
              Math.max(
                this.traceThicknessByObstacleSegmentId.get(segmentId) ?? 0,
                segmentTraceThickness,
              ),
            )
          }
        }
      }

      return segments
    })
    this.segmentTree = this.useTraceWidthAwareClearance
      ? new SegmentTree(this.filteredObstaclePathSegments, routeSegmentMargin)
      : new SegmentTree(this.filteredObstaclePathSegments)

    this.filteredVias = candidateRoutes.flatMap((hdRoute) => {
      if (this.isSameNetRoute(hdRoute)) {
        return []
      }

      const vias = hdRoute.vias
      const filteredVias: Array<{ x: number; y: number; diameter: number }> = []
      for (const via of vias) {
        const margin =
          this.OBSTACLE_MARGIN +
          this.clearanceTraceThickness / 2 +
          hdRoute.viaDiameter / 2
        const minX = via.x - margin
        const maxX = via.x + margin
        const minY = via.y - margin
        const maxY = via.y + margin

        if (
          minX <= bounds.maxX &&
          maxX >= bounds.minX &&
          minY <= bounds.maxY &&
          maxY >= bounds.minY
        ) {
          filteredVias.push({ ...via, diameter: hdRoute.viaDiameter })
        }
      }
      return filteredVias
    })

    // Helper function to extract jumper pads from a route
    const extractJumperPads = (
      jumpers: Jumper[],
      connectionName: string,
    ): Array<{
      center: { x: number; y: number }
      width: number
      height: number
      connectionName: string
    }> => {
      const pads: Array<{
        center: { x: number; y: number }
        width: number
        height: number
        connectionName: string
      }> = []

      for (const jumper of jumpers) {
        const dims =
          JUMPER_DIMENSIONS[jumper.footprint] ?? JUMPER_DIMENSIONS["0603"]

        // Determine jumper orientation to get correct pad dimensions
        const dx = jumper.end.x - jumper.start.x
        const dy = jumper.end.y - jumper.start.y
        const isHorizontal = Math.abs(dx) > Math.abs(dy)
        const padWidth = isHorizontal ? dims.padLength : dims.padWidth
        const padHeight = isHorizontal ? dims.padWidth : dims.padLength

        // Check if start pad is within bounds
        const startMargin =
          this.OBSTACLE_MARGIN + this.clearanceTraceThickness / 2
        if (
          jumper.start.x - padWidth / 2 - startMargin <= bounds.maxX &&
          jumper.start.x + padWidth / 2 + startMargin >= bounds.minX &&
          jumper.start.y - padHeight / 2 - startMargin <= bounds.maxY &&
          jumper.start.y + padHeight / 2 + startMargin >= bounds.minY
        ) {
          pads.push({
            center: jumper.start,
            width: padWidth,
            height: padHeight,
            connectionName: connectionName,
          })
        }

        // Check if end pad is within bounds
        if (
          jumper.end.x - padWidth / 2 - startMargin <= bounds.maxX &&
          jumper.end.x + padWidth / 2 + startMargin >= bounds.minX &&
          jumper.end.y - padHeight / 2 - startMargin <= bounds.maxY &&
          jumper.end.y + padHeight / 2 + startMargin >= bounds.minY
        ) {
          pads.push({
            center: jumper.end,
            width: padWidth,
            height: padHeight,
            connectionName: connectionName,
          })
        }
      }

      return pads
    }

    // Collect jumper pads from other routes as obstacles
    this.filteredJumperPads = candidateRoutes.flatMap((hdRoute) => {
      if (this.isSameNetRoute(hdRoute)) {
        return []
      }

      return extractJumperPads(hdRoute.jumpers ?? [], hdRoute.connectionName)
    })

    // Also add our own route's jumper pads as obstacles
    // (we shouldn't simplify traces through our own jumper pads)
    if (this.inputRoute.jumpers && this.inputRoute.jumpers.length > 0) {
      this.filteredJumperPads.push(
        ...extractJumperPads(
          this.inputRoute.jumpers,
          this.inputRoute.connectionName,
        ),
      )

      // Identify which route points correspond to our jumper pads
      // These points MUST be preserved during simplification
      for (const jumper of this.inputRoute.jumpers) {
        for (let i = 0; i < this.inputRoute.route.length; i++) {
          const p = this.inputRoute.route[i]
          // Check if this point matches start or end of jumper
          if (
            (Math.abs(p.x - jumper.start.x) < 0.01 &&
              Math.abs(p.y - jumper.start.y) < 0.01) ||
            (Math.abs(p.x - jumper.end.x) < 0.01 &&
              Math.abs(p.y - jumper.end.y) < 0.01)
          ) {
            this.jumperPadPointIndices.add(i)
          }
        }
      }
    }

    // Compute path segments and total length
    this.computePathSegments()
    // Budget minimum-distance advances, step-size retries, and layer changes.
    this.MAX_ITERATIONS = Math.max(
      this.MAX_ITERATIONS,
      6 *
        (Math.ceil(this.totalPathLength / this.minStepSize) +
          this.pathSegments.length),
    )
  }

  // Compute the path segments and their distances
  private computePathSegments() {
    let cumulativeDistance = 0

    for (let i = 0; i < this.inputRoute.route.length - 1; i++) {
      const start = this.inputRoute.route[i]
      const end = this.inputRoute.route[i + 1]

      // Calculate segment length using Euclidean distance
      // Coincident via anchors still need a distinct sampling interval so
      // advancing onto the entering layer cannot revisit the same transition.
      const length = Math.max(
        Number.EPSILON,
        Math.sqrt((end.x - start.x) ** 2 + (end.y - start.y) ** 2) + i / 10000,
      )

      this.pathSegments.push({
        start,
        end,
        length,
        startDistance: cumulativeDistance,
        endDistance: cumulativeDistance + length,
      })

      cumulativeDistance += length
    }

    this.totalPathLength = cumulativeDistance
  }

  // Helper to check if two points are the same
  private arePointsEqual(p1: Point, p2: Point): boolean {
    return p1.x === p2.x && p1.y === p2.y && p1.z === p2.z
  }

  // Get point at a specific distance along the path
  private getPointAtDistance(distance: number): Point {
    // Ensure distance is within bounds
    distance = Math.max(0, Math.min(distance, this.totalPathLength))

    // Find the segment that contains this distance
    const segment = this.pathSegments.find(
      (seg) => distance >= seg.startDistance && distance <= seg.endDistance,
    )

    if (!segment) {
      // Fallback to last point if segment not found
      return this.inputRoute.route[this.inputRoute.route.length - 1]
    }

    // Calculate interpolation factor (between 0 and 1)
    const factor = (distance - segment.startDistance) / segment.length

    // Interpolate the point
    return {
      x: segment.start.x + factor * (segment.end.x - segment.start.x),
      y: segment.start.y + factor * (segment.end.y - segment.start.y),
      z: factor < 0.5 ? segment.start.z : segment.end.z, // Z doesn't interpolate - use the segment's start z value
    }
  }

  // Find nearest index in the original route for a given distance
  private getNearestIndexForDistance(distance: number): number {
    if (distance <= 0) return 0
    if (distance >= this.totalPathLength)
      return this.inputRoute.route.length - 1

    // Find the segment that contains this distance
    const segmentIndex = this.pathSegments.findIndex(
      (seg) => distance >= seg.startDistance && distance <= seg.endDistance,
    )

    if (segmentIndex === -1) return 0

    // If closer to the end of the segment, return the next index
    const segment = this.pathSegments[segmentIndex]
    const midDistance = (segment.startDistance + segment.endDistance) / 2

    return distance > midDistance ? segmentIndex + 1 : segmentIndex
  }

  // Check if a path segment is valid
  isValidPathSegment(start: Point, end: Point): boolean {
    // Check if the segment intersects with any obstacle
    for (const obstacle of this.filteredObstacles) {
      if (!obstacle.__zLayers?.includes(start.z)) {
        continue
      }

      const distToObstacle =
        obstacle.isNonPlatedHole &&
        obstacle.shape === "circle" &&
        obstacle.width === obstacle.height
          ? pointToSegmentDistance(obstacle.center, start, end) -
            obstacle.width / 2
          : segmentToBoxMinDistance(start, end, obstacle)

      // Check if the line might intersect with this obstacle's borders
      if (
        distToObstacle <
        (obstacle.isNonPlatedHole
          ? this.holeCenterlineClearance
          : this.OBSTACLE_MARGIN + this.clearanceTraceThickness / 2)
      ) {
        return false
      }
    }

    // Check if the segment intersects with any other route
    const segmentsThatCouldIntersect =
      this.segmentTree.getSegmentsThatCouldIntersect(start, end)
    for (const [otherSegA, otherSegB, segId] of segmentsThatCouldIntersect) {
      // Only check intersection if we're on the same layer
      if (otherSegA.z === start.z && otherSegB.z === start.z) {
        const distBetweenSegments = minimumDistanceBetweenSegments(
          { x: start.x, y: start.y },
          { x: end.x, y: end.y },
          { x: otherSegA.x, y: otherSegA.y },
          { x: otherSegB.x, y: otherSegB.y },
        )
        if (!this.useTraceWidthAwareClearance) {
          if (
            distBetweenSegments <
            this.OBSTACLE_MARGIN + this.TRACE_THICKNESS
          ) {
            return false
          }
          continue
        }
        const otherTraceThickness =
          this.traceThicknessByObstacleSegmentId.get(segId)
        if (otherTraceThickness === undefined) {
          throw new Error(`Missing trace thickness for segment "${segId}"`)
        }
        const requiredSeparation =
          this.OBSTACLE_MARGIN +
          this.clearanceTraceThickness / 2 +
          otherTraceThickness / 2
        // Subtracting board coordinates can put two parallel traces at
        // the exact design limit a few floating-point units below it.
        const roundoff =
          Number.EPSILON *
          Math.max(
            1,
            Math.abs(start.x),
            Math.abs(start.y),
            Math.abs(end.x),
            Math.abs(end.y),
          ) *
          2
        if (distBetweenSegments + roundoff < requiredSeparation) {
          return false
        }
      }
    }

    for (const via of this.filteredVias) {
      if (
        pointToSegmentDistance(via, start, end) <
        this.OBSTACLE_MARGIN +
          via.diameter / 2 +
          this.clearanceTraceThickness / 2
      ) {
        return false
      }
    }

    // Check if the segment intersects with any jumper pads
    for (const jumperPad of this.filteredJumperPads) {
      const distToJumperPad = segmentToBoxMinDistance(start, end, jumperPad)

      if (
        distToJumperPad <
        this.OBSTACLE_MARGIN + this.clearanceTraceThickness / 2
      ) {
        return false
      }
    }

    if (this.outline && this.outline.length >= 3) {
      const crossesOutline = doesSegmentCrossPolygonBoundary({
        start: { x: start.x, y: start.y },
        end: { x: end.x, y: end.y },
        polygon: this.outline,
        margin: this.minBoardEdgeClearance + this.inputRoute.traceThickness / 2,
      })

      if (crossesOutline) {
        return false
      }
    }

    return true
  }

  // Check if a path with multiple points is valid
  isValidPath(pointsInRoute: Point[]): boolean {
    if (pointsInRoute.length < 2) return true

    // Check for layer changes - we don't allow simplifying across layer changes
    for (let i = 0; i < pointsInRoute.length - 1; i++) {
      if (pointsInRoute[i].z !== pointsInRoute[i + 1].z) {
        return false
      }
    }

    // Check each segment of the path
    for (let i = 0; i < pointsInRoute.length - 1; i++) {
      if (!this.isValidPathSegment(pointsInRoute[i], pointsInRoute[i + 1])) {
        return false
      }
    }

    return true
  }

  // Find a valid 45-degree path between two points
  private find45DegreePath(start: Point, end: Point): Point[] | null {
    // Skip if points are the same
    if (this.arePointsEqual(start, end)) {
      return [start]
    }

    // Skip 45-degree check if we're on different layers
    if (start.z !== end.z) {
      return null
    }

    // Calculate potential 45-degree paths
    const possiblePaths = calculate45DegreePaths(
      { x: start.x, y: start.y },
      { x: end.x, y: end.y },
    )

    // Check each path for validity
    for (const path of possiblePaths) {
      // Convert the 2D points to 3D points with the correct z value
      const fullPath = path.map((p) => ({ x: p.x, y: p.y, z: start.z }))

      // Check if this path is valid
      if (this.isValidPath(fullPath)) {
        return fullPath
      }
    }

    // No valid 45-degree path found
    return null
  }

  // Normal clearance checks ignore same-net copper. Retain a corner
  // when removing it could disconnect a branch or a via.
  private touchesJunction(corner: Point, radius: number): boolean {
    for (const peer of this.sameNetRoutes) {
      if (
        peer.vias.some(
          (via) =>
            Math.hypot(via.x - corner.x, via.y - corner.y) <=
            radius + peer.viaDiameter / 2,
        )
      )
        return true
      for (let i = 1; i < peer.route.length; i++) {
        const start = peer.route[i - 1]
        const end = peer.route[i]
        if (start.z !== corner.z || end.z !== corner.z) continue
        const width = Math.max(
          start.traceThickness ?? peer.traceThickness,
          end.traceThickness ?? peer.traceThickness,
        )
        if (pointToSegmentDistance(corner, start, end) <= radius + width / 2)
          return true
      }
    }
    return false
  }

  private hasWidthChange(point: RoutePoint): boolean {
    return (
      point.traceThickness !== undefined &&
      point.traceThickness !== this.inputRoute.traceThickness
    )
  }

  // Two legal 45° paths can meet at a right angle. Only cut the join
  // when the diagonal passes the same clearance checks as the paths.
  private chamferPathJoin(
    index: number,
    next: RoutePoint,
    widthsAssigned = false,
  ): void {
    const previous = this.newRoute[index - 1]
    const corner = this.newRoute[index]
    if (!previous || !corner || !formsRightAngle(previous, corner, next)) return
    // During simplification, explicit widths mark anchors. After width selection
    // every point can have a width, including the interior of a uniform run.
    if (
      !widthsAssigned &&
      (previous.traceThickness !== undefined ||
        corner.traceThickness !== undefined)
    )
      return
    if (
      corner.pcb_port_id ||
      "terminalApproach" in corner ||
      this.hasWidthChange(previous) ||
      this.hasWidthChange(corner) ||
      this.hasWidthChange(next) ||
      previous.toNextSegmentCircuitJsonMetadata ||
      corner.toNextSegmentCircuitJsonMetadata ||
      previous.toNextSegmentType ||
      corner.toNextSegmentType ||
      corner.insideJumperPad
    )
      return

    const dx = previous.x - corner.x
    const dy = previous.y - corner.y
    const ex = next.x - corner.x
    const ey = next.y - corner.y
    const incoming = Math.hypot(dx, dy)
    const outgoing = Math.hypot(ex, ey)

    const width = this.inputRoute.traceThickness
    if (!(width > 0) || width > this.clearanceTraceThickness) return
    const { x, y, z } = corner
    for (let cut = Math.min(incoming, outgoing) / 2; cut >= width; cut /= 2) {
      const start = {
        x: x + (dx * cut) / incoming,
        y: y + (dy * cut) / incoming,
        z,
      }
      const end = {
        x: x + (ex * cut) / outgoing,
        y: y + (ey * cut) / outgoing,
        z,
      }
      if (this.touchesJunction(corner, cut + width / 2)) continue
      if (this.isValidPathSegment(start, end)) {
        this.newRoute.splice(index, 1, start, end)
        return
      }
    }
  }

  /** Keep the repaired path and all of its via locations. */
  chamferCorners(): HighDensityIntraNodeRoute {
    const { route } = this.inputRoute
    this.newRoute = route.slice()
    for (let i = route.length - 2; i > 0; i--) {
      this.chamferPathJoin(i, this.newRoute[i + 1], true)
    }
    if (this.newRoute.length === route.length) return this.inputRoute
    return { ...this.inputRoute, route: this.newRoute }
  }

  chamferSurvivingShortcutJoins(joins: Point[]): void {
    const key = ({ x, y, z }: Point): string => `${x},${y},${z}`
    const joinKeys = new Set(joins.map(key))
    for (let index = this.newRoute.length - 2; index > 0; index--) {
      if (joinKeys.has(key(this.newRoute[index]))) {
        this.chamferPathJoin(index, this.newRoute[index + 1])
      }
    }
  }

  // Add a path to the result, skipping the first point if it's already added
  private addPathToResult(path: Point[]) {
    if (path.length === 0) return

    const last = this.newRoute.at(-1)
    const joinsPrevious = last && this.arePointsEqual(last, path[0])
    if (joinsPrevious && path.length > 1) {
      this.shortcutJoins.push(last)
      if (this.isFinalPass)
        this.chamferPathJoin(this.newRoute.length - 1, path[1])
    }

    for (let i = joinsPrevious ? 1 : 0; i < path.length; i++) {
      this.newRoute.push(path[i])
    }
    this.currentStepSize = this.maxStepSize
  }

  private appendOriginalRouteSlice(
    startDistance: number,
    endIndexInclusive: number,
  ) {
    const startIndex = this.pathSegments.findIndex(
      (segment) =>
        startDistance >= segment.startDistance &&
        startDistance <= segment.endDistance,
    )
    if (startIndex === -1) {
      throw new Error(
        `Could not find path segment containing distance ${startDistance}`,
      )
    }

    for (
      let routeIndex = startIndex + 1;
      routeIndex <= endIndexInclusive &&
      routeIndex < this.inputRoute.route.length;
      routeIndex++
    ) {
      const originalPoint = this.inputRoute.route[routeIndex]
      const lastPointInNewRoute = this.newRoute[this.newRoute.length - 1]

      if (
        lastPointInNewRoute &&
        this.arePointsEqual(lastPointInNewRoute, originalPoint)
      ) {
        continue
      }

      // A preserved tail can contain a layer change past the last sample.
      // Copy its drill as well as both wire anchors.
      if (
        this.useTraceWidthAwareClearance &&
        lastPointInNewRoute &&
        lastPointInNewRoute.z !== originalPoint.z &&
        this.inputRoute.vias.some(
          (via) => via.x === originalPoint.x && via.y === originalPoint.y,
        )
      ) {
        this.newVias.push({ x: originalPoint.x, y: originalPoint.y })
      }
      this.newRoute.push({ ...originalPoint })
    }
  }

  private advanceAlongOriginalSegment(): void {
    // Advance along the input polyline. Nearest-vertex rounding can skip
    // the corner just ahead of the tail and draw an unchecked chord.
    const segmentIndex = this.pathSegments.findIndex(
      (segment) => segment.endDistance > this.tailDistanceAlongPath,
    )
    const segment = this.pathSegments[segmentIndex]
    if (!segment) throw new Error("No original segment ahead of the tail")
    this.appendOriginalRouteSlice(this.tailDistanceAlongPath, segmentIndex + 1)
    this.tailDistanceAlongPath = segment.endDistance
    this.headDistanceAlongPath = segment.endDistance
    this.currentStepSize = this.maxStepSize
  }

  moveHead(distance: number) {
    this.lastHeadMoveDistance = distance
    this.headDistanceAlongPath = Math.min(
      this.headDistanceAlongPath + distance,
      this.totalPathLength,
    )
  }

  stepBackAndReduceStepSize() {
    this.headDistanceAlongPath = Math.max(
      this.tailDistanceAlongPath,
      this.headDistanceAlongPath - this.lastHeadMoveDistance,
    )
    this.currentStepSize = Math.max(
      this.minStepSize,
      this.currentStepSize * this.STEP_SIZE_REDUCTION_FACTOR,
    )
  }

  _step() {
    const tailHasReachedEnd = this.tailDistanceAlongPath >= this.totalPathLength
    const headHasReachedEnd = this.headDistanceAlongPath >= this.totalPathLength

    if (tailHasReachedEnd) {
      // Make sure to add the last point if needed
      const lastPoint = this.inputRoute.route[this.inputRoute.route.length - 1]
      if (
        this.newRoute.length === 0 ||
        !this.arePointsEqual(this.newRoute[this.newRoute.length - 1], lastPoint)
      ) {
        // TODO find path from tail to end w/ 45 degree paths
        this.newRoute.push(lastPoint)
      }
      this.solved = true
      return
    }

    if (headHasReachedEnd) {
      const tailPoint = this.getPointAtDistance(this.tailDistanceAlongPath)
      const endPoint = this.inputRoute.route[this.inputRoute.route.length - 1]

      // Try to find a valid 45-degree path
      const path45 = this.find45DegreePath(tailPoint, endPoint)

      if (path45) {
        // Add the path to the result
        this.addPathToResult(path45)
        this.solved = true
        return
      }

      // No valid 45-degree path to the end. Keep any valid simplified prefix
      // and preserve only the remaining original tail to guarantee connectivity.
      const connectorStartDistance = this.lastValidPath
        ? this.lastValidPathHeadDistance
        : this.tailDistanceAlongPath

      if (this.lastValidPath) {
        this.addPathToResult(this.lastValidPath)
        this.lastValidPath = null
      }

      const startIndex = this.getNearestIndexForDistance(connectorStartDistance)
      this.appendOriginalRouteSlice(
        connectorStartDistance,
        this.inputRoute.route.length - 1,
      )

      this.tailDistanceAlongPath = this.totalPathLength
      this.headDistanceAlongPath = this.totalPathLength
      this.solved = true
      return
    }

    // Increment head distance but don't go past the end of the path
    this.moveHead(this.currentStepSize)

    // Get the points between tail and head distances
    const tailPoint = this.getPointAtDistance(this.tailDistanceAlongPath)
    const headPoint = this.getPointAtDistance(this.headDistanceAlongPath)

    // Check for layer changes between tail and head
    const tailIndex = this.getNearestIndexForDistance(
      this.tailDistanceAlongPath,
    )
    const headIndex = this.getNearestIndexForDistance(
      this.headDistanceAlongPath,
    )

    // If there's a potential layer change in this segment
    let layerChangeBtwHeadAndTail = false
    let layerChangeAtDistance = -1

    for (let i = tailIndex; i < headIndex; i++) {
      if (
        i + 1 < this.inputRoute.route.length &&
        this.inputRoute.route[i].z !== this.inputRoute.route[i + 1].z
      ) {
        layerChangeBtwHeadAndTail = true
        // Find the segment with the layer change
        const changeSegmentIndex = i
        layerChangeAtDistance =
          this.pathSegments[changeSegmentIndex].startDistance
        break
      }
    }

    if (
      layerChangeBtwHeadAndTail &&
      this.lastHeadMoveDistance > this.minStepSize
    ) {
      this.stepBackAndReduceStepSize()
      return
    }

    // Check for jumper pad points between tail and head
    // These points must be preserved exactly like layer changes
    let jumperPadBtwHeadAndTail = false
    let jumperPadAtIndex = -1
    let jumperPadAtDistance = -1

    for (let i = tailIndex + 1; i <= headIndex; i++) {
      if (this.jumperPadPointIndices.has(i)) {
        jumperPadBtwHeadAndTail = true
        jumperPadAtIndex = i
        // Find the distance to this jumper pad point
        if (i > 0 && i - 1 < this.pathSegments.length) {
          jumperPadAtDistance = this.pathSegments[i - 1].endDistance
        } else {
          jumperPadAtDistance = this.pathSegments[0]?.startDistance ?? 0
        }
        break
      }
    }

    if (
      jumperPadBtwHeadAndTail &&
      this.lastHeadMoveDistance > this.minStepSize
    ) {
      this.stepBackAndReduceStepSize()
      return
    }

    // If there's a jumper pad point, handle it (force stop at the pad)
    if (jumperPadBtwHeadAndTail && jumperPadAtIndex >= 0) {
      const jumperPadPoint = this.inputRoute.route[jumperPadAtIndex]

      // 1. Add the last valid path found *before* the jumper pad.
      if (this.lastValidPath) {
        this.addPathToResult(this.lastValidPath)
        this.lastValidPath = null
      }

      // 2. Ensure the route connects *exactly* to the jumper pad location
      const lastPointInNewRoute = this.newRoute[this.newRoute.length - 1]
      if (
        !lastPointInNewRoute ||
        lastPointInNewRoute.x !== jumperPadPoint.x ||
        lastPointInNewRoute.y !== jumperPadPoint.y
      ) {
        // Add the jumper pad point explicitly
        this.newRoute.push({
          x: jumperPadPoint.x,
          y: jumperPadPoint.y,
          z: jumperPadPoint.z,
        })
      }

      // 3. Reset state for the next segment (after the jumper pad)
      this.currentStepSize = this.maxStepSize
      this.tailDistanceAlongPath = jumperPadAtDistance
      this.headDistanceAlongPath = this.tailDistanceAlongPath
      this.lastValidPath = null
      this.lastValidPathHeadDistance = this.tailDistanceAlongPath

      return
    }

    // If there's a layer change, handle it
    // Inside the _step method, within the layer change handling block:
    // A route can start at a via, so its first layer change is at distance 0.
    if (layerChangeBtwHeadAndTail && layerChangeAtDistance >= 0) {
      const connectorStartDistance = this.lastValidPath
        ? this.lastValidPathHeadDistance
        : this.tailDistanceAlongPath
      // Get the point *after* the layer change from the original route.
      // This point's XY coordinates define the via location.
      const indexAfterLayerChange =
        this.getNearestIndexForDistance(layerChangeAtDistance) + 1
      const pointAfterChange = this.inputRoute.route[indexAfterLayerChange]
      const viaLocation = { x: pointAfterChange.x, y: pointAfterChange.y }

      // 1. Add the last valid path found *before* the layer change.
      if (this.lastValidPath) {
        this.addPathToResult(this.lastValidPath)
        this.lastValidPath = null // Clear it after adding
      }

      // 2. Reach the via on the current layer without introducing an
      // unchecked shortcut. If a direct 45-degree path is illegal, preserve
      // the original geometry up to the via.
      const lastPointInNewRoute = this.newRoute[this.newRoute.length - 1]
      const viaPointOnLeavingLayer = {
        x: viaLocation.x,
        y: viaLocation.y,
        z: lastPointInNewRoute.z,
      }

      if (!this.arePointsEqual(lastPointInNewRoute, viaPointOnLeavingLayer)) {
        const pathToVia = this.find45DegreePath(
          lastPointInNewRoute,
          viaPointOnLeavingLayer,
        )

        if (pathToVia) {
          this.addPathToResult(pathToVia)
        } else {
          this.appendOriginalRouteSlice(
            connectorStartDistance,
            indexAfterLayerChange - 1,
          )
        }
      }

      // 3. Add the via itself.
      this.newVias.push(viaLocation)

      // 4. Add the point *after* the layer change, starting the segment on the *new* layer.
      // Ensure this point also uses the precise via location and the *new* Z coordinate.
      this.newRoute.push({
        x: viaLocation.x,
        y: viaLocation.y,
        z: pointAfterChange.z, // Use the Z of the layer we are entering
      })

      // 5. Reset state for the next segment.
      this.currentStepSize = this.maxStepSize

      // Update tail to the start of the segment *after* the layer change point
      const segmentIndexAfterChange = this.pathSegments.findIndex(
        (seg) => seg.start === pointAfterChange,
      )

      if (segmentIndexAfterChange !== -1) {
        this.tailDistanceAlongPath =
          this.pathSegments[segmentIndexAfterChange].startDistance
        this.headDistanceAlongPath = this.tailDistanceAlongPath // Reset head to tail
        this.lastValidPath = null // Ensure lastValidPath is clear
        this.lastValidPathHeadDistance = this.tailDistanceAlongPath
      } else if (indexAfterLayerChange < this.inputRoute.route.length) {
        // Check if it's the last point - if so, we are done as there are no more segments
        if (indexAfterLayerChange === this.inputRoute.route.length - 1) {
          this.solved = true
          return
        }

        // Fallback if the exact segment wasn't found but index is valid
        // This might happen due to floating point comparisons if getPointAtDistance was used previously
        console.warn(
          "Fallback used for tailDistanceAlongPath after layer change",
        )
        const segment = this.pathSegments.find(
          (seg) => seg.start === this.inputRoute.route[indexAfterLayerChange],
        )
        if (segment) {
          this.tailDistanceAlongPath = segment.startDistance
          this.headDistanceAlongPath = this.tailDistanceAlongPath
          this.lastValidPath = null
          this.lastValidPathHeadDistance = this.tailDistanceAlongPath
        } else {
          console.error(
            `[${this.inputRoute.connectionName}] Could not find segment start after layer change. Path might be incomplete.
            Index sought: ${indexAfterLayerChange}, Point: (${this.inputRoute.route[indexAfterLayerChange].x.toFixed(3)}, ${this.inputRoute.route[indexAfterLayerChange].y.toFixed(3)}, z=${this.inputRoute.route[indexAfterLayerChange].z})
            Route Length: ${this.inputRoute.route.length}, Path Segments: ${this.pathSegments.length}`,
          )
          this.solved = true // Prevent infinite loop
        }
      } else {
        // Layer change occurred at the very last point/segment.
        console.warn("Layer change occurred at the end of the path.")
        // The last point on the new layer is already added. We are done.
        this.solved = true
      }

      return // End the step after handling the layer change
    }

    // Try to find a valid 45-degree path from tail to head
    const path45 = this.find45DegreePath(tailPoint, headPoint)

    if (!path45 && this.lastHeadMoveDistance > this.minStepSize) {
      this.stepBackAndReduceStepSize()
      return
    }

    if (!path45 && !this.lastValidPath) {
      // Coarse passes can jump to the next original vertex. Keep the fine
      // sample spacing on the last pass to find short exits beside pads.
      if (this.useTraceWidthAwareClearance && this.isCoarsePass) {
        this.advanceAlongOriginalSegment()
        return
      }
      const previousDistance = this.tailDistanceAlongPath
      const oldTailPoint = tailPoint

      // Move tail and head forward by stepSize
      this.tailDistanceAlongPath += this.minStepSize
      this.moveHead(this.minStepSize)

      let newTailIndex = this.getNearestIndexForDistance(
        this.tailDistanceAlongPath,
      )
      // A minimum-size step can span a short segment and its via. Stop on
      // the leaving layer so the layer-change handler preserves the via.
      for (let i = tailIndex; i < newTailIndex; i++) {
        if (this.inputRoute.route[i].z !== this.inputRoute.route[i + 1].z) {
          newTailIndex = i
          // Clamp the distance even when the leaving-layer vertex is
          // already in newRoute. Otherwise the sampler advances past the
          // via without appending its entering-layer anchor.
          this.tailDistanceAlongPath = this.pathSegments[i].startDistance
          break
        }
      }
      const newTailPoint = this.inputRoute.route[newTailIndex]
      const lastRoutePoint =
        this.inputRoute.route[this.inputRoute.route.length - 1]

      // Add the segment from old tail to new tail
      if (
        !this.arePointsEqual(oldTailPoint, newTailPoint) &&
        !this.arePointsEqual(newTailPoint, lastRoutePoint)
      ) {
        // A minimum step can round past a corner. Keep the original
        // vertices when the replacement chord would cut through copper.
        const skipsCorner =
          newTailIndex > 0 &&
          this.pathSegments[newTailIndex - 1].startDistance > previousDistance
        if (
          this.useTraceWidthAwareClearance &&
          skipsCorner &&
          !this.isValidPathSegment(oldTailPoint, newTailPoint)
        ) {
          this.appendOriginalRouteSlice(previousDistance, newTailIndex)
        } else {
          this.newRoute.push(newTailPoint)
        }
        // Start the next validated path at the vertex appended above.
        this.tailDistanceAlongPath =
          newTailIndex === 0
            ? 0
            : this.pathSegments[newTailIndex - 1].endDistance
      }

      return
    }

    if (path45) {
      // Valid 45-degree path found, store it and continue expanding
      this.lastValidPath = path45
      this.lastValidPathHeadDistance = this.headDistanceAlongPath
      return
    }

    // No valid path found, use the last valid path and reset
    if (this.lastValidPath) {
      this.addPathToResult(this.lastValidPath)
      this.lastValidPath = null
      this.tailDistanceAlongPath = this.lastValidPathHeadDistance
      this.moveHead(this.minStepSize)
    }
  }

  visualize(): GraphicsObject {
    const graphics = this.getVisualsForNewRouteAndObstacles()

    // Highlight current head and tail positions
    const tailPoint = this.getPointAtDistance(this.tailDistanceAlongPath)
    const headPoint = this.getPointAtDistance(this.headDistanceAlongPath)

    graphics.points.push({
      x: tailPoint.x,
      y: tailPoint.y,
      color: "yellow",
      label: ["Tail", `z: ${tailPoint.z}`].join("\n"),
    })

    graphics.points.push({
      x: headPoint.x,
      y: headPoint.y,
      color: "orange",
      label: ["Head", `z: ${headPoint.z}`].join("\n"),
    })

    const tentativeHead = this.getPointAtDistance(
      this.headDistanceAlongPath + this.currentStepSize,
    )
    graphics.points.push({
      x: tentativeHead.x,
      y: tentativeHead.y,
      color: "red",
      label: ["Tentative Head", `z: ${tentativeHead.z}`].join("\n"),
    })

    // Add visualization of the path segments
    let distance = 0
    while (distance < this.totalPathLength) {
      const point = this.getPointAtDistance(distance)
      graphics.circles.push({
        center: {
          x: point.x,
          y: point.y,
        },
        radius: 0.05,
        fill: "rgba(100, 100, 100, 0.5)",
      })
      distance += this.totalPathLength / 20 // Show 20 markers along the path
    }

    // Visualize the current prospective 45-degree path from tail to head
    if (this.lastValidPath && this.lastValidPath.length > 1) {
      // Draw the path in a bright cyan color to make it stand out
      for (let i = 0; i < this.lastValidPath.length - 1; i++) {
        graphics.lines.push({
          points: [
            { x: this.lastValidPath[i].x, y: this.lastValidPath[i].y },
            {
              x: this.lastValidPath[i + 1].x,
              y: this.lastValidPath[i + 1].y,
            },
          ],
          strokeColor: "rgba(0, 255, 255, 0.9)", // Bright cyan
          strokeDash: "3, 3", // Dashed line to indicate it's a prospective path
        })
      }
    }

    return graphics
  }
}
