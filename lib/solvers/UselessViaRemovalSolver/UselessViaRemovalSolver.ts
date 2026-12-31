import { ObstacleSpatialHashIndex } from "../../data-structures/ObstacleTree"
import { SegmentTree } from "../../data-structures/SegmentTree"
import { BaseSolver } from "../BaseSolver"
import { HighDensityRoute } from "../../types/high-density-types"
import { Obstacle } from "../../types"
import { GraphicsObject } from "graphics-debug"
import { mapZToLayerName } from "../../utils/mapZToLayerName"
import { HighDensityRouteSpatialIndex } from "../../data-structures/HighDensityRouteSpatialIndex"
import { SingleRouteUselessViaRemovalSolver } from "./SingleRouteUselessViaRemovalSolver"
import { getJumpersGraphics } from "../../utils/getJumperGraphics"
import { createObjectsWithZLayers } from "../../utils/createObjectsWithZLayers"
import { getClearanceObstacle } from "../../utils/getClearanceObstacle"
import type { ConnectivityMap } from "circuit-json-to-connectivity-map"

export interface UselessViaRemovalSolverInput {
  unsimplifiedHdRoutes: HighDensityRoute[]
  /** Routed copper that participates in collision checks but is never changed. */
  otherHdRoutes?: ReadonlyArray<HighDensityRoute>
  obstacles: Obstacle[]
  colorMap: Record<string, string>
  layerCount: number
  connMap: ConnectivityMap
  outline?: Array<{ x: number; y: number }>
  sectionClearance?: number
  geometryShortcutTraceMargin?: number
  geometryShortcutObstacleMargin?: number
  enableGeometryShortcuts?: boolean
  enableObstacleDetourShortcuts?: boolean
  /** Generate bounded same-layer detours around routed copper. */
  enableRoutedTraceDetours?: boolean
  /** Keep the first and last route points on their original layers. */
  preserveRouteEndpoints?: boolean
  /**
   * Physical copper-layer indices on which each PCB-port terminal can directly
   * accept a route endpoint without a via, keyed by PCB port id.
   */
  terminalLayerIndicesByPcbPortId?: ReadonlyMap<string, ReadonlySet<number>>
}

export class UselessViaRemovalSolver extends BaseSolver {
  override getSolverName(): string {
    return "UselessViaRemovalSolver"
  }

  unsimplifiedHdRoutes: HighDensityRoute[]
  optimizedHdRoutes: HighDensityRoute[]
  unprocessedRoutes: HighDensityRoute[]

  activeSubSolver?: SingleRouteUselessViaRemovalSolver | null | undefined = null

  obstacleSHI: ObstacleSpatialHashIndex | null = null
  /**
   * Axis-aligned clearance enclosure of the obstacles. Rotated pads are
   * enlarged to their rotated bounds so collision/clearance checks cannot cut
   * through rotated copper. Falls back to `obstacleSHI` when no rotated pads
   * exist so there is no extra index-building cost.
   */
  clearanceObstacleSHI: ObstacleSpatialHashIndex | null = null
  hdRouteSHI: HighDensityRouteSpatialIndex | null = null

  constructor(private input: UselessViaRemovalSolverInput) {
    super()
    this.input = {
      ...input,
      obstacles: createObjectsWithZLayers(input.obstacles, input.layerCount),
    }
    this.MAX_ITERATIONS = 1e6
    this.unsimplifiedHdRoutes = input.unsimplifiedHdRoutes
    this.optimizedHdRoutes = []
    this.unprocessedRoutes = [...input.unsimplifiedHdRoutes]

    this.obstacleSHI = new ObstacleSpatialHashIndex(
      "flatbush",
      this.input.obstacles,
    )
    const hasRotatedObstacles = this.input.obstacles.some(
      (o) => Boolean(o.ccwRotationDegrees) && o.shape !== "circle",
    )
    this.clearanceObstacleSHI = hasRotatedObstacles
      ? new ObstacleSpatialHashIndex(
          "flatbush",
          this.input.obstacles.map(getClearanceObstacle),
        )
      : this.obstacleSHI
    this.hdRouteSHI = new HighDensityRouteSpatialIndex([
      ...this.unsimplifiedHdRoutes,
      ...(input.otherHdRoutes ?? []),
    ])
  }

  _step() {
    if (this.activeSubSolver) {
      this.activeSubSolver.step()
      if (this.activeSubSolver.solved) {
        const optimizedRoute = this.activeSubSolver.getOptimizedHdRoute()
        this.hdRouteSHI!.removeRoute(optimizedRoute.connectionName)
        this.hdRouteSHI!.addRoute(optimizedRoute)
        this.optimizedHdRoutes.push(optimizedRoute)
        this.activeSubSolver = null
      } else if (this.activeSubSolver.failed || this.activeSubSolver.error) {
        this.error = this.activeSubSolver.error
        this.failed = true
      }
      return
    }

    const unprocessedRoute = this.unprocessedRoutes.shift()
    if (!unprocessedRoute) {
      this.solved = true
      return
    }

    this.activeSubSolver = new SingleRouteUselessViaRemovalSolver({
      hdRouteSHI: this.hdRouteSHI!,
      obstacleSHI: this.obstacleSHI!,
      clearanceObstacleSHI: this.clearanceObstacleSHI!,
      unsimplifiedRoute: unprocessedRoute,
      connMap: this.input.connMap,
      outline: this.input.outline,
      sectionClearance: this.input.sectionClearance,
      geometryShortcutTraceMargin: this.input.geometryShortcutTraceMargin,
      geometryShortcutObstacleMargin: this.input.geometryShortcutObstacleMargin,
      enableGeometryShortcuts: this.input.enableGeometryShortcuts,
      enableObstacleDetourShortcuts: this.input.enableObstacleDetourShortcuts,
      enableRoutedTraceDetours: this.input.enableRoutedTraceDetours,
      preserveRouteEndpoints: this.input.preserveRouteEndpoints,
      terminalLayerIndicesByPcbPortId:
        this.input.terminalLayerIndicesByPcbPortId,
    })
  }

  getOptimizedHdRoutes(): HighDensityRoute[] | null {
    return this.optimizedHdRoutes
  }

  visualize(): GraphicsObject {
    const visualization: GraphicsObject &
      Pick<Required<GraphicsObject>, "points" | "lines" | "rects" | "circles"> =
      {
        lines: [],
        points: [],
        rects: [],
        circles: [],
        coordinateSystem: "cartesian",
        title: "Useless Via Removal Solver",
      }

    // Visualize obstacles
    for (const obstacle of this.input.obstacles) {
      let fillColor = "rgba(128, 128, 128, 0.2)" // Default faded gray
      const strokeColor = "rgba(128, 128, 128, 0.5)"
      const isOnLayer0 = obstacle.__zLayers?.includes(0)
      const isOnLayer1 = obstacle.__zLayers?.includes(1)

      if (isOnLayer0 && isOnLayer1) {
        fillColor = "rgba(128, 0, 128, 0.2)" // Faded purple for both layers
      } else if (isOnLayer0) {
        fillColor = "rgba(255, 0, 0, 0.2)" // Faded red for layer 0
      } else if (isOnLayer1) {
        fillColor = "rgba(0, 0, 255, 0.2)" // Faded blue for layer 1
      }

      visualization.rects.push({
        center: obstacle.center,
        width: obstacle.width,
        height: obstacle.height,
        fill: fillColor,
        label: `Obstacle (Z: ${obstacle.__zLayers?.join(", ")})`,
      })
    }

    // Display each optimized route
    for (const route of this.optimizedHdRoutes) {
      // Skip routes with no points
      if (route.route.length === 0) continue

      const color = this.input.colorMap[route.connectionName] || "#888888"

      // Add lines connecting route points on the same layer
      for (let i = 0; i < route.route.length - 1; i++) {
        const current = route.route[i]
        const next = route.route[i + 1]

        // Only draw segments that are on the same layer
        if (current.z === next.z) {
          visualization.lines.push({
            points: [
              { x: current.x, y: current.y },
              { x: next.x, y: next.y },
            ],
            strokeColor: current.z === 0 ? "red" : "blue",
            strokeWidth: route.traceThickness,
            label: `${route.connectionName} (z=${current.z})`,
          })
        }
      }

      // Add circles for vias
      for (const via of route.vias) {
        visualization.circles.push({
          center: { x: via.x, y: via.y },
          radius: route.viaDiameter / 2,
          fill: "rgba(255, 0, 255, 0.5)",
          label: `${route.connectionName} via`,
        })
      }

      // Draw jumpers
      if (route.jumpers && route.jumpers.length > 0) {
        const jumperGraphics = getJumpersGraphics(route.jumpers, {
          color,
          label: route.connectionName,
        })
        visualization.rects.push(...(jumperGraphics.rects ?? []))
        visualization.lines.push(...(jumperGraphics.lines ?? []))
      }
    }

    if (this.activeSubSolver) {
      visualization.lines.push(
        ...(this.activeSubSolver.visualize().lines ?? []),
      )
    }

    return visualization
  }
}
