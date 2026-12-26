import { getClearanceObstacle } from "../../utils/getClearanceObstacle"
import { BaseSolver } from "../BaseSolver"
import { getCopperColor } from "../../utils/getCopperColor"
import { safeTransparentize } from "../colors"
import { HighDensityRoute } from "../../types/high-density-types"
import { Obstacle } from "../../types"
import { ConnectivityMap } from "circuit-json-to-connectivity-map"
import { UselessViaRemovalSolver } from "../UselessViaRemovalSolver/UselessViaRemovalSolver"
import { MultiSimplifiedPathSolver } from "../SimplifiedPathSolver/MultiSimplifiedPathSolver"
import { SameNetViaMergerSolver } from "../SameNetViaMergerSolver/SameNetViaMergerSolver"
import { GraphicsObject } from "graphics-debug"
import { getJumpersGraphics } from "../../utils/getJumperGraphics"
import { createObjectsWithZLayers } from "../../utils/createObjectsWithZLayers"
import { CrossingViaReductionSolver } from "../CrossingViaReductionSolver/crossing-via-reduction-solver"

type Phase =
  | "via_removal"
  | "crossing_via_reduction"
  | "via_merging"
  | "path_simplification"

const VIA_INSIDE_OBSTACLE_TOLERANCE = 1e-6

const pointInsideMultilayerObstacle = (
  point: { x: number; y: number },
  obstacle: Obstacle,
): boolean =>
  (obstacle.__zLayers?.length ?? obstacle.layers?.length ?? 0) > 1 &&
  Math.abs(point.x - obstacle.center.x) <=
    obstacle.width / 2 + VIA_INSIDE_OBSTACLE_TOLERANCE &&
  Math.abs(point.y - obstacle.center.y) <=
    obstacle.height / 2 + VIA_INSIDE_OBSTACLE_TOLERANCE

/**
 * TraceSimplificationSolver consolidates trace optimization by iteratively applying
 * via removal, crossing via reduction, via merging, and path simplification
 * phases. The second via-removal pass can route short local detours around
 * blocking pads while removing a via pair.
 *
 * The solver operates in four alternating phases per iteration:
 * 1. "via_removal" - Removes unnecessary vias from routes using UselessViaRemovalSolver
 * 2. "crossing_via_reduction" - Swaps layer ownership at crossings to remove via pairs
 * 3. "via_merging" - Merges redundant vias on the same net using SameNetViaMergerSolver
 * 4. "path_simplification" - Simplifies routing paths using MultiSimplifiedPathSolver
 *
 * Each iteration consists of all phases executed sequentially.
 */
export class TraceSimplificationSolver extends BaseSolver {
  override getSolverName(): string {
    return "TraceSimplificationSolver"
  }

  hdRoutes: HighDensityRoute[] = []

  private readonly preservedRouteEndpoints?: ReadonlyMap<
    string,
    {
      start: HighDensityRoute["route"][number]
      end: HighDensityRoute["route"][number]
    }
  >

  simplificationPipelineLoops = 0

  MAX_SIMPLIFICATION_PIPELINE_LOOPS: number = 2

  PHASE_ORDER: Phase[] = [
    "via_removal",
    "crossing_via_reduction",
    "via_merging",
    "path_simplification",
  ]

  private readonly clearanceObstacles: Obstacle[]
  private readonly clearance: number
  currentPhase: Phase = "via_removal"

  /** Callback to extract results from the active sub-solver */
  extractResult: ((solver: BaseSolver) => HighDensityRoute[]) | null = null

  /** Returns the simplified routes. This is the primary output of the solver. */
  get simplifiedHdRoutes(): HighDensityRoute[] {
    return this.hdRoutes
  }

  /**
   * Creates a new TraceSimplificationSolver
   * @param simplificationConfig Configuration object containing:
   *   - hdRoutes: Initial high-density routes to simplify
   *   - obstacles: Board obstacles to avoid during simplification
   *   - connMap: Connectivity map for routing validation
   *   - colorMap: Mapping of net names to colors for visualization
   *   - outline: Optional board outline boundary
   *   - defaultViaDiameter: Default diameter for vias
   *   - layerCount: Number of routing layers
   *   - minTraceToPadEdgeClearance: Minimum trace-edge clearance to pads/vias
   *   - minBoardEdgeClearance: Minimum trace-edge clearance to the board outline
   *   - otherHdRoutes: Immutable routed traces to avoid while simplifying
   *   - netByConnectionName: Explicit net metadata for synthetic route names
   *   - enableCrossingViaReduction: Enables coordinated crossing layer swaps
   *   - preserveRouteEndpoints: Prevents simplification from moving endpoint
   *     coordinates or layers when routes represent spliceable local sections
   *   - useTraceWidthAwareClearance: Uses each route segment's actual copper
   *     width when checking path-simplification clearance
   *   - enableVertexShortcuts: Adds a vertex cleanup pass after path sampling
   *   - terminalLayerIndicesByPcbPortId: Physical copper-layer indices on
   *     which each PCB-port terminal can directly accept a route endpoint
   *     without a via
   *   - iterations: Number of complete simplification iterations (default: 2)
   */
  constructor(
    private readonly simplificationConfig: {
      readonly hdRoutes: ReadonlyArray<HighDensityRoute>
      readonly obstacles: ReadonlyArray<Obstacle>
      readonly connMap: ConnectivityMap
      readonly colorMap: Readonly<Record<string, string>>
      readonly outline?: ReadonlyArray<{ x: number; y: number }>
      readonly defaultViaDiameter: number
      readonly layerCount: number
      readonly minTraceToPadEdgeClearance?: number
      readonly minTraceToHoleEdgeClearance?: number
      readonly minBoardEdgeClearance?: number
      readonly otherHdRoutes?: ReadonlyArray<HighDensityRoute>
      readonly netByConnectionName?: ReadonlyMap<string, string>
      readonly enableCrossingViaReduction?: boolean
      readonly enableRoutedTraceDetours?: boolean
      readonly preserveRouteEndpoints?: boolean
      readonly useTraceWidthAwareClearance?: boolean
      readonly enableVertexShortcuts?: boolean
      /** Leave corner finishing to the caller when clearance repair follows. */
      readonly enableChamfers?: boolean
      readonly terminalLayerIndicesByPcbPortId?: ReadonlyMap<
        string,
        ReadonlySet<number>
      >
    },
  ) {
    super()
    this.simplificationConfig = {
      ...simplificationConfig,
      obstacles: createObjectsWithZLayers(
        simplificationConfig.obstacles,
        simplificationConfig.layerCount,
      ),
    }
    // Pipeline 11 checks the same minimum edge gap against both traces and
    // pads. Preserve the fixed margin of the legacy, uniform-width mode.
    this.clearance = simplificationConfig.useTraceWidthAwareClearance
      ? Math.max(0.1, simplificationConfig.minTraceToPadEdgeClearance ?? 0.1)
      : 0.1
    this.clearanceObstacles =
      this.simplificationConfig.obstacles.map(getClearanceObstacle)
    this.hdRoutes = this.markThroughObstacleSegments(
      simplificationConfig.hdRoutes,
    )
    if (simplificationConfig.preserveRouteEndpoints) {
      const endpointByConnectionName = new Map<
        string,
        {
          start: HighDensityRoute["route"][number]
          end: HighDensityRoute["route"][number]
        }
      >()
      for (const route of simplificationConfig.hdRoutes) {
        const start = route.route[0]
        const end = route.route.at(-1)
        if (!start || !end) {
          throw new Error(
            `TraceSimplificationSolver cannot preserve endpoints for empty route "${route.connectionName}"`,
          )
        }
        if (endpointByConnectionName.has(route.connectionName)) {
          throw new Error(
            `TraceSimplificationSolver cannot preserve endpoints for duplicate route "${route.connectionName}"`,
          )
        }
        endpointByConnectionName.set(route.connectionName, {
          start: { ...start },
          end: { ...end },
        })
      }
      this.preservedRouteEndpoints = endpointByConnectionName
    }
    this.MAX_ITERATIONS = 100e6
  }

  private validatePreservedRouteEndpoints(routes: HighDensityRoute[]): void {
    if (!this.preservedRouteEndpoints) return
    if (routes.length !== this.preservedRouteEndpoints.size) {
      throw new Error(
        `TraceSimplificationSolver changed the preserved route set (expected ${this.preservedRouteEndpoints.size}, got ${routes.length})`,
      )
    }

    const outputConnectionNames = new Set<string>()
    const pointsMatch = (
      left: HighDensityRoute["route"][number],
      right: HighDensityRoute["route"][number],
    ) =>
      Math.abs(left.x - right.x) <= VIA_INSIDE_OBSTACLE_TOLERANCE &&
      Math.abs(left.y - right.y) <= VIA_INSIDE_OBSTACLE_TOLERANCE &&
      left.z === right.z

    for (const route of routes) {
      if (outputConnectionNames.has(route.connectionName)) {
        throw new Error(
          `TraceSimplificationSolver produced duplicate preserved route "${route.connectionName}"`,
        )
      }
      outputConnectionNames.add(route.connectionName)
      const expected = this.preservedRouteEndpoints.get(route.connectionName)
      const start = route.route[0]
      const end = route.route.at(-1)
      if (
        !expected ||
        !start ||
        !end ||
        !pointsMatch(start, expected.start) ||
        !pointsMatch(end, expected.end)
      ) {
        throw new Error(
          `TraceSimplificationSolver changed a preserved endpoint for route "${route.connectionName}"`,
        )
      }
    }
  }

  private isSameNetObstacle(route: HighDensityRoute, obstacle: Obstacle) {
    return obstacle.connectedTo.some(
      (connectedId) =>
        connectedId === route.connectionName ||
        connectedId === route.rootConnectionName ||
        this.simplificationConfig.connMap.areIdsConnected(
          route.connectionName,
          connectedId,
        ) ||
        (route.rootConnectionName !== undefined &&
          this.simplificationConfig.connMap.areIdsConnected(
            route.rootConnectionName,
            connectedId,
          )),
    )
  }

  private getSameNetObstacleForSegment(
    route: HighDensityRoute,
    start: { x: number; y: number },
    end: { x: number; y: number },
  ) {
    return this.simplificationConfig.obstacles.find(
      (obstacle) =>
        pointInsideMultilayerObstacle(start, obstacle) &&
        pointInsideMultilayerObstacle(end, obstacle) &&
        this.isSameNetObstacle(route, obstacle),
    )
  }

  private isViaInsideSameNetObstacle(
    route: HighDensityRoute,
    via: { x: number; y: number },
  ) {
    return this.simplificationConfig.obstacles.some(
      (obstacle) =>
        pointInsideMultilayerObstacle(via, obstacle) &&
        this.isSameNetObstacle(route, obstacle),
    )
  }

  markThroughObstacleSegments(
    routes: ReadonlyArray<HighDensityRoute>,
  ): HighDensityRoute[] {
    return routes.map((route) => ({
      ...route,
      route: route.route.map((point, index, points) => {
        const nextPoint = points[index + 1]
        const sameNetObstacle =
          nextPoint &&
          point.z !== nextPoint.z &&
          this.getSameNetObstacleForSegment(route, point, nextPoint)

        if (sameNetObstacle) {
          return {
            ...point,
            toNextSegmentType: "through_obstacle" as const,
            ...(sameNetObstacle.circuitJsonMetadata
              ? {
                  toNextSegmentCircuitJsonMetadata:
                    sameNetObstacle.circuitJsonMetadata,
                }
              : {}),
          }
        }

        const finalizedPoint = { ...point }
        delete finalizedPoint.toNextSegmentType
        delete finalizedPoint.toNextSegmentCircuitJsonMetadata
        return finalizedPoint
      }),
      vias: route.vias.filter(
        (via) => !this.isViaInsideSameNetObstacle(route, via),
      ),
    }))
  }

  _step() {
    if (
      this.simplificationPipelineLoops >= this.MAX_SIMPLIFICATION_PIPELINE_LOOPS
    ) {
      this.solved = true
      return
    }

    // If we have an active sub-solver, let it run
    if (this.activeSubSolver) {
      this.activeSubSolver.step()

      if (!this.activeSubSolver.failed && !this.activeSubSolver.solved) {
        return
      }

      if (this.activeSubSolver.solved) {
        // Capture output using the registered callback
        if (this.extractResult) {
          const extractedRoutes = this.extractResult(this.activeSubSolver)
          this.validatePreservedRouteEndpoints(extractedRoutes)
          this.hdRoutes = this.markThroughObstacleSegments(extractedRoutes)
        }

        // Clear activeSubSolver
        this.activeSubSolver = null
        this.extractResult = null

        // Advance phase
        if (this.currentPhase === "via_removal") {
          this.currentPhase = this.simplificationConfig
            .enableCrossingViaReduction
            ? "crossing_via_reduction"
            : "via_merging"
        } else if (this.currentPhase === "crossing_via_reduction") {
          this.currentPhase = "via_merging"
        } else if (this.currentPhase === "via_merging") {
          this.currentPhase = "path_simplification"
        } else {
          this.currentPhase = "via_removal"
          this.simplificationPipelineLoops++
        }

        // Check if all iterations are complete
        if (
          this.simplificationPipelineLoops >=
          this.MAX_SIMPLIFICATION_PIPELINE_LOOPS
        ) {
          this.solved = true
          return
        }
      } else if (this.activeSubSolver.failed) {
        this.failed = true
        this.error =
          this.activeSubSolver.error ??
          "Sub-solver failed without error message"
        return
      }
    }

    // No active sub-solver, start the next one
    if (!this.activeSubSolver && !this.solved) {
      switch (this.currentPhase) {
        case "via_removal":
          this.activeSubSolver = new UselessViaRemovalSolver({
            enableRoutedTraceDetours:
              this.simplificationConfig.enableRoutedTraceDetours,
            unsimplifiedHdRoutes: this.hdRoutes,
            otherHdRoutes: [...(this.simplificationConfig.otherHdRoutes ?? [])],
            // Endpoint layer eligibility uses the actual pads, not enlarged
            // clearance boxes. Pipeline 11 keeps both endpoints fixed.
            obstacles: this.simplificationConfig.preserveRouteEndpoints
              ? this.clearanceObstacles
              : [...this.simplificationConfig.obstacles],
            sectionClearance: this.simplificationConfig
              .useTraceWidthAwareClearance
              ? this.clearance
              : undefined,
            colorMap: { ...this.simplificationConfig.colorMap },
            layerCount: this.simplificationConfig.layerCount,
            connMap: this.simplificationConfig.connMap,
            outline: this.simplificationConfig.outline
              ? [...this.simplificationConfig.outline]
              : undefined,
            geometryShortcutTraceMargin: this.clearance,
            geometryShortcutObstacleMargin:
              this.simplificationConfig.minTraceToPadEdgeClearance ?? 0.15,
            // Delay the quadratic anchor search until the first path pass has
            // reduced the route point count.
            enableGeometryShortcuts: this.simplificationPipelineLoops > 0,
            enableObstacleDetourShortcuts:
              this.simplificationConfig.enableCrossingViaReduction === true &&
              this.simplificationPipelineLoops > 0,
            preserveRouteEndpoints:
              this.simplificationConfig.preserveRouteEndpoints,
            terminalLayerIndicesByPcbPortId:
              this.simplificationConfig.terminalLayerIndicesByPcbPortId,
          })
          this.extractResult = (s) =>
            (s as UselessViaRemovalSolver).getOptimizedHdRoutes() ?? []
          break

        case "crossing_via_reduction":
          this.activeSubSolver = new CrossingViaReductionSolver({
            inputHdRoutes: this.hdRoutes,
            otherHdRoutes: [...(this.simplificationConfig.otherHdRoutes ?? [])],
            obstacles: this.clearanceObstacles,
            connMap: this.simplificationConfig.connMap,
            layerCount: this.simplificationConfig.layerCount,
            outline: this.simplificationConfig.outline
              ? [...this.simplificationConfig.outline]
              : undefined,
            traceMargin: this.clearance,
            obstacleMargin:
              this.simplificationConfig.minTraceToPadEdgeClearance ?? 0.15,
          })
          this.extractResult = (s) =>
            (s as CrossingViaReductionSolver).getReducedHdRoutes()
          break

        case "via_merging":
          this.activeSubSolver = new SameNetViaMergerSolver({
            preserveOtherRouteTopology: true,
            clearance: this.clearance,
            inputHdRoutes: this.hdRoutes,
            otherHdRoutes: [...(this.simplificationConfig.otherHdRoutes ?? [])],
            netByConnectionName: this.simplificationConfig.netByConnectionName,
            obstacles: this.clearanceObstacles,
            colorMap: { ...this.simplificationConfig.colorMap },
            layerCount: this.simplificationConfig.layerCount,
            connMap: this.simplificationConfig.connMap,
            outline: this.simplificationConfig.outline
              ? [...this.simplificationConfig.outline]
              : undefined,
            preserveRouteEndpoints:
              this.simplificationConfig.preserveRouteEndpoints,
          })
          this.extractResult = (s) =>
            (s as SameNetViaMergerSolver).getMergedViaHdRoutes() ?? []
          break

        case "path_simplification":
          this.activeSubSolver = new MultiSimplifiedPathSolver({
            unsimplifiedHdRoutes: this.hdRoutes,
            // Keep finishing cuts out of the next via and path searches.
            isFinalPass:
              this.simplificationConfig.enableChamfers !== false &&
              this.simplificationPipelineLoops + 1 ===
                this.MAX_SIMPLIFICATION_PIPELINE_LOOPS,
            otherHdRoutes: [...(this.simplificationConfig.otherHdRoutes ?? [])],
            obstacles: this.clearanceObstacles,
            connMap: this.simplificationConfig.connMap,
            colorMap: { ...this.simplificationConfig.colorMap },
            outline: this.simplificationConfig.outline
              ? [...this.simplificationConfig.outline]
              : undefined,
            minTraceToHoleEdgeClearance:
              this.simplificationConfig.minTraceToHoleEdgeClearance,
            clearance: this.clearance,
            minBoardEdgeClearance:
              this.simplificationConfig.minBoardEdgeClearance,
            defaultViaDiameter: this.simplificationConfig.defaultViaDiameter,
            useTraceWidthAwareClearance:
              this.simplificationConfig.useTraceWidthAwareClearance,
            enableVertexShortcuts:
              this.simplificationConfig.enableVertexShortcuts,
          })
          this.extractResult = (s) =>
            (s as MultiSimplifiedPathSolver).simplifiedHdRoutes
          break

        default:
          this.failed = true
          this.error = `Unknown phase: ${this.currentPhase}`
          break
      }
    }
  }

  visualize(): GraphicsObject {
    if (this.activeSubSolver) {
      return this.activeSubSolver.visualize()
    }

    const visualization: GraphicsObject & {
      lines: NonNullable<GraphicsObject["lines"]>
      points: NonNullable<GraphicsObject["points"]>
      rects: NonNullable<GraphicsObject["rects"]>
      circles: NonNullable<GraphicsObject["circles"]>
    } = {
      lines: [],
      points: [],
      rects: [],
      circles: [],
      coordinateSystem: "cartesian",
      title: "Trace Simplification Solver",
    }

    const { layerCount, obstacles, otherHdRoutes } = this.simplificationConfig
    for (const obstacle of obstacles) {
      const layers = obstacle.__zLayers ?? []
      const color =
        layers.length === 1 ? getCopperColor(layers[0]!, layerCount) : "purple"
      visualization.rects.push({
        center: obstacle.center,
        width: obstacle.width,
        height: obstacle.height,
        layer: `z${layers.join(",")}`,
        fill: safeTransparentize(color, 0.8),
        label: `Obstacle (Z: ${layers.join(", ")})`,
      })
    }

    // Draw immutable routed copper as subdued, dashed layer-colored peers.
    for (const route of otherHdRoutes ?? []) {
      for (let i = 0; i < route.route.length - 1; i++) {
        const current = route.route[i]
        const next = route.route[i + 1]
        if (current.z !== next.z) continue

        visualization.lines.push({
          points: [
            { x: current.x, y: current.y },
            { x: next.x, y: next.y },
          ],
          layer: `z${current.z}`,
          strokeColor: safeTransparentize(
            getCopperColor(current.z, layerCount),
            0.3,
          ),
          strokeWidth: route.traceThickness,
          strokeDash: [0.08, 0.08],
          label: `${route.connectionName} immutable (z=${current.z})`,
        })
      }

      for (const via of route.vias) {
        visualization.circles.push({
          center: { x: via.x, y: via.y },
          radius: route.viaDiameter / 2,
          fill: "rgba(96, 96, 96, 0.45)",
          label: `${route.connectionName} immutable via`,
        })
      }
    }

    // Draw output routes and vias
    for (const route of this.hdRoutes) {
      if (route.route.length === 0) continue

      // Draw lines connecting route points on the same layer
      for (let i = 0; i < route.route.length - 1; i++) {
        const current = route.route[i]
        const next = route.route[i + 1]

        if (current.z === next.z) {
          visualization.lines.push({
            points: [
              { x: current.x, y: current.y },
              { x: next.x, y: next.y },
            ],
            layer: `z${current.z}`,
            strokeColor: getCopperColor(current.z, layerCount),
            strokeWidth: route.traceThickness,
            label: `${route.connectionName} (z=${current.z})`,
          })
        }
      }

      // Draw circles for vias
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
          color: "orange",
          label: route.connectionName,
        })
        visualization.rects.push(...(jumperGraphics.rects ?? []))
        visualization.lines.push(...(jumperGraphics.lines ?? []))
      }
    }

    return visualization
  }
}
