import { ConnectivityMap } from "circuit-json-to-connectivity-map"
import { GraphicsObject } from "graphics-debug"
import { Obstacle } from "../../types"
import { HighDensityIntraNodeRoute } from "../../types/high-density-types"
import { combineVisualizations } from "../../utils/combineVisualizations"
import { createObjectsWithZLayers } from "../../utils/createObjectsWithZLayers"
import { BaseSolver } from "../BaseSolver"
import {
  SingleSimplifiedPathSolver5,
  formsRightAngle,
  getMaxTraceThickness,
} from "./SingleSimplifiedPathSolver5_Deg45"
import { VertexShortcutPathSolver } from "./VertexShortcutPathSolver"
import { PathSimplificationGeometryIndex } from "../../data-structures/PathSimplificationGeometryIndex"

function hasRightAngle(points: HighDensityIntraNodeRoute["route"]): boolean {
  for (let i = 1; i + 1 < points.length; i++) {
    if (formsRightAngle(points[i - 1], points[i], points[i + 1])) return true
  }
  return false
}

export class MultiSimplifiedPathSolver extends BaseSolver {
  override getSolverName(): string {
    return "MultiSimplifiedPathSolver"
  }

  simplifiedHdRoutes: HighDensityIntraNodeRoute[]

  currentUnsimplifiedHdRouteIndex = 0

  activeSubSolver: SingleSimplifiedPathSolver5 | null = null

  unsimplifiedHdRoutes: HighDensityIntraNodeRoute[]
  otherHdRoutes: ReadonlyArray<HighDensityIntraNodeRoute>
  obstacles: Obstacle[]
  connMap: ConnectivityMap
  colorMap: Record<string, string>
  outline?: Array<{ x: number; y: number }>
  minTraceToHoleEdgeClearance?: number
  private readonly clearance: number
  minBoardEdgeClearance: number
  defaultViaDiameter: number
  useTraceWidthAwareClearance: boolean
  enableVertexShortcuts: boolean
  private readonly isFinalPass: boolean
  private shortcutJoins: SingleSimplifiedPathSolver5["shortcutJoins"] = []
  private readonly geometryIndex: PathSimplificationGeometryIndex

  constructor(params: {
    unsimplifiedHdRoutes: HighDensityIntraNodeRoute[]
    /** Routed copper that participates in collision checks but is never changed. */
    otherHdRoutes?: ReadonlyArray<HighDensityIntraNodeRoute>
    obstacles: Obstacle[]
    connMap?: ConnectivityMap
    colorMap?: Record<string, string>
    outline?: Array<{ x: number; y: number }>
    minTraceToHoleEdgeClearance?: number
    clearance?: number
    minBoardEdgeClearance?: number
    defaultViaDiameter?: number
    useTraceWidthAwareClearance?: boolean
    enableVertexShortcuts?: boolean
    isFinalPass?: boolean
  }) {
    super()
    this.MAX_ITERATIONS = 100e6

    this.unsimplifiedHdRoutes = params.unsimplifiedHdRoutes
    this.otherHdRoutes = params.otherHdRoutes ?? []
    const inferredLayerCount =
      Math.max(
        2,
        ...[...params.unsimplifiedHdRoutes, ...this.otherHdRoutes].flatMap(
          (r) => r.route.map((p) => p.z + 1),
        ),
      ) || 2
    this.obstacles = createObjectsWithZLayers(
      params.obstacles,
      inferredLayerCount,
    )
    this.connMap = params.connMap || new ConnectivityMap({})
    this.colorMap = params.colorMap || {}
    this.outline = params.outline
    this.minTraceToHoleEdgeClearance = params.minTraceToHoleEdgeClearance
    this.clearance = params.clearance ?? 0.1
    this.minBoardEdgeClearance = params.minBoardEdgeClearance ?? 0.2
    this.defaultViaDiameter = params.defaultViaDiameter ?? 0.3
    this.useTraceWidthAwareClearance =
      params.useTraceWidthAwareClearance ?? false
    this.isFinalPass = params.isFinalPass ?? true
    this.enableVertexShortcuts = params.enableVertexShortcuts ?? false
    this.geometryIndex = new PathSimplificationGeometryIndex(
      this.unsimplifiedHdRoutes,
      this.otherHdRoutes,
      this.obstacles,
    )

    this.simplifiedHdRoutes = []
  }

  private getPathConfig(routeIndex: number, maxTraceThickness?: number) {
    return {
      obstacles: this.obstacles,
      connMap: this.connMap,
      colorMap: this.colorMap,
      outline: this.outline,
      minTraceToHoleEdgeClearance: this.minTraceToHoleEdgeClearance,
      clearance: this.clearance,
      minBoardEdgeClearance: this.minBoardEdgeClearance,
      useTraceWidthAwareClearance: this.useTraceWidthAwareClearance,
      geometryQuery: {
        index: this.geometryIndex,
        routeIndex,
        maxTraceThickness,
      },
    }
  }

  /** Finish repaired paths without resampling them or moving vias. */
  chamferCorners(): HighDensityIntraNodeRoute[] {
    const routes = this.unsimplifiedHdRoutes
    const copper = routes.concat(this.otherHdRoutes)
    const maxTraceThickness = getMaxTraceThickness(copper)
    let result = routes
    for (const [routeIndex, inputRoute] of routes.entries()) {
      if (inputRoute.jumpers?.length || !hasRightAngle(inputRoute.route))
        continue

      const solver = new SingleSimplifiedPathSolver5({
        ...this.getPathConfig(routeIndex, maxTraceThickness),
        inputRoute,
        otherHdRoutes: copper,
        useTraceWidthAwareClearance: true,
      })
      const finished = solver.chamferCorners()
      if (finished === inputRoute) continue
      if (result === routes) result = routes.slice()
      result[routeIndex] = finished
      this.geometryIndex.replaceRoute(routeIndex, finished)
    }
    return result
  }

  _step() {
    const hdRoute =
      this.unsimplifiedHdRoutes[this.currentUnsimplifiedHdRouteIndex]
    if (!this.activeSubSolver) {
      if (!hdRoute) {
        this.solved = true
        return
      }

      this.activeSubSolver = new SingleSimplifiedPathSolver5({
        inputRoute: hdRoute,
        isFinalPass: this.isFinalPass && !this.enableVertexShortcuts,
        isCoarsePass: !this.isFinalPass,
        otherHdRoutes: this.otherHdRoutes.concat(
          this.unsimplifiedHdRoutes
            .slice(this.currentUnsimplifiedHdRouteIndex + 1)
            .concat(this.simplifiedHdRoutes),
        ),
        ...this.getPathConfig(this.currentUnsimplifiedHdRouteIndex),
      })
      this.currentUnsimplifiedHdRouteIndex++
      return
    }

    this.activeSubSolver.step()
    if (this.activeSubSolver.failed) {
      this.failed = true
      this.error = this.activeSubSolver.error
      return
    }
    if (this.activeSubSolver.solved) {
      if (
        this.enableVertexShortcuts &&
        !(this.activeSubSolver instanceof VertexShortcutPathSolver)
      ) {
        // Keep the original vertices available to the shortcut search.
        this.shortcutJoins = this.isFinalPass
          ? this.activeSubSolver.shortcutJoins
          : []
        this.activeSubSolver = new VertexShortcutPathSolver({
          inputRoute: this.activeSubSolver.simplifiedRoute,
          otherHdRoutes: this.activeSubSolver.otherHdRoutes,
          ...this.getPathConfig(this.currentUnsimplifiedHdRouteIndex - 1),
        })
        return
      }
      if (this.activeSubSolver instanceof VertexShortcutPathSolver) {
        this.activeSubSolver.chamferSurvivingShortcutJoins(this.shortcutJoins)
      }
      const simplifiedRoute = this.activeSubSolver.simplifiedRoute
      this.geometryIndex.replaceRoute(
        this.currentUnsimplifiedHdRouteIndex - 1,
        simplifiedRoute,
      )
      this.simplifiedHdRoutes.push(simplifiedRoute)
      this.activeSubSolver = null
    }
  }

  visualize(): GraphicsObject {
    if (this.activeSubSolver) {
      return this.activeSubSolver.visualize()
    }

    const graphics: GraphicsObject &
      Pick<Required<GraphicsObject>, "points" | "lines" | "rects" | "circles"> =
      {
        lines: [],
        points: [],
        circles: [],
        rects: [],
        coordinateSystem: "cartesian",
        title: "Multi Simplified Path Solver",
      }

    // Visualize the original unsimplified routes in red with transparency
    for (const route of this.unsimplifiedHdRoutes) {
      if (
        this.simplifiedHdRoutes.some(
          (r) => r.connectionName === route.connectionName,
        )
      ) {
        continue
      }

      for (let i = 0; i < route.route.length - 1; i++) {
        graphics.lines.push({
          points: [
            { x: route.route[i].x, y: route.route[i].y },
            { x: route.route[i + 1].x, y: route.route[i + 1].y },
          ],
          strokeColor:
            route.route[i].z === 1
              ? "rgba(0, 0, 255, 0.4)"
              : "rgba(255, 0, 0, 0.4)",
          strokeWidth: 0.15,
          strokeDash: route.route[i].z === 1 ? [0.5, 0.5] : undefined,
        })
      }

      // Draw vias for unsimplified routes
      for (const via of route.vias || []) {
        graphics.circles.push({
          center: via,
          radius: (route.viaDiameter ?? this.defaultViaDiameter) / 2,
          fill: "rgba(0, 0, 255, 0.4)",
        })
      }
    }

    // Visualize the simplified routes with colors from colorMap or gray if not found
    for (const route of this.simplifiedHdRoutes) {
      const routeColor =
        this.colorMap?.[route.connectionName] || "rgba(128, 128, 128, 0.8)"

      // Draw the route lines
      for (let i = 0; i < route.route.length - 1; i++) {
        graphics.lines.push({
          points: [
            { x: route.route[i].x, y: route.route[i].y },
            { x: route.route[i + 1].x, y: route.route[i + 1].y },
          ],
          strokeWidth: 0.15,
          strokeColor: routeColor,
          strokeDash: route.route[i].z === 1 ? [0.5, 0.5] : undefined,
          step: 1,
        })
      }

      // Visualize vias
      for (const via of route.vias || []) {
        graphics.circles.push({
          center: via,
          radius: route.viaDiameter / 2,
          fill: "rgba(0, 0, 255, 0.5)",
          step: 1,
        })
      }
    }

    // Visualize the original unsimplified routes in red
    for (const route of this.unsimplifiedHdRoutes) {
      // Draw the route lines
      for (let i = 0; i < route.route.length - 1; i++) {
        graphics.lines.push({
          points: [
            { x: route.route[i].x, y: route.route[i].y },
            { x: route.route[i + 1].x, y: route.route[i + 1].y },
          ],
          strokeWidth: 0.15,
          strokeColor: "rgba(255, 0, 0, 0.2)",
          strokeDash: [0.5, 0.5],
          step: 0,
          layer: `z${route.route[i].z.toString()}`,
        })
      }

      // Add small circles at each point of the original route
      for (const point of route.vias) {
        graphics.circles.push({
          center: { x: point.x, y: point.y },
          radius: route.viaDiameter / 2,
          fill: "rgba(255, 0, 0, 0.2)",
          step: 0,
        })
      }
    }

    // Visualize obstacles
    for (const obstacle of this.obstacles) {
      graphics.rects.push({
        center: obstacle.center,
        width: obstacle.width,
        height: obstacle.height,
        fill: obstacle.layers?.includes("top")
          ? "rgba(255, 0, 0, 0.3)"
          : obstacle.layers?.includes("bottom")
            ? "rgba(0, 0, 255, 0.3)"
            : "rgba(128, 128, 128, 0.3)",
      })
    }

    // Highlight the current route being processed
    if (
      this.currentUnsimplifiedHdRouteIndex < this.unsimplifiedHdRoutes.length
    ) {
      const currentRoute =
        this.unsimplifiedHdRoutes[this.currentUnsimplifiedHdRouteIndex]

      // Add a label to the first point of the current route
      if (currentRoute.route.length > 0) {
        graphics.circles.push({
          center: {
            x: currentRoute.route[0].x,
            y: currentRoute.route[0].y,
          },
          radius: 0.2,
          fill: "yellow",
          label: "Current",
        })
      }
    }

    return graphics
  }
}
