import { getViaPointIndexes } from "./getViaPointIndexes"
import { ObstacleSpatialHashIndex } from "../../data-structures/ObstacleTree"
import { BaseSolver } from "../BaseSolver"
import {
  HighDensityIntraNodeRoute,
  HighDensityRoute,
} from "../../types/high-density-types"
import { Obstacle } from "../../types"
import { GraphicsObject } from "graphics-debug"
import { HighDensityRouteSpatialIndex } from "../../data-structures/HighDensityRouteSpatialIndex"
import { ConnectivityMap } from "circuit-json-to-connectivity-map"
import { getJumpersGraphics } from "../../utils/getJumperGraphics"
import { createObjectsWithZLayers } from "../../utils/createObjectsWithZLayers"
import { getClearanceObstacle } from "../../utils/getClearanceObstacle"
import { doesSegmentCrossPolygonBoundary } from "../../utils/polygonContainment"
import {
  pointToSegmentDistance,
  segmentToBoxMinDistance,
} from "@tscircuit/math-utils"

export interface SameNetViaMergerSolverInput {
  inputHdRoutes: HighDensityRoute[]
  clearance?: number
  /** Keep cleanup from adding connections around unmodified routes. */
  preserveOtherRouteTopology?: boolean
  /** Routed copper that participates in collision checks but is never changed. */
  otherHdRoutes?: ReadonlyArray<HighDensityRoute>
  /** Explicit connection metadata for routes whose names are not in connMap. */
  netByConnectionName?: ReadonlyMap<string, string>
  obstacles: Obstacle[]
  colorMap: Record<string, string>
  layerCount: number
  connMap: ConnectivityMap
  outline?: Array<{ x: number; y: number }>
  /** Prevent transition clusters that touch a route endpoint from moving. */
  preserveRouteEndpoints?: boolean
}

type Via = {
  x: number
  y: number
  diameter: number
  net: string
  routeIndex: number
  layers: number[]
  mutable: boolean
}

type RetainedAnchors = Map<
  HighDensityRoute["route"][number],
  "before" | "after"
>

type ViaGroup = { keep: Via; remove: Via[]; shared: boolean }

const NEAR_VIA_MERGE_DISTANCE_MULTIPLIER = 2.5
const OBSTACLE_MARGIN = 0.1

const viaTransitionClusterTouchesRouteEndpoint = (
  route: HighDensityRoute,
  via: HighDensityRoute["vias"][number],
): boolean => {
  const indexes = getViaPointIndexes(route, via)
  return indexes.has(0) || indexes.has(route.route.length - 1)
}

export class SameNetViaMergerSolver extends BaseSolver {
  override getSolverName(): string {
    return "SameNetViaMergerSolver"
  }

  inputHdRoutes: HighDensityRoute[]
  mergedViaHdRoutes: HighDensityRoute[]
  unprocessedRoutes: HighDensityRoute[]
  vias: Via[]
  offendingVias: [Via, Via][]
  currentViaRoutes: HighDensityIntraNodeRoute[] = []
  connMap: ConnectivityMap
  colorMap: Record<string, string>
  outline?: Array<{ x: number; y: number }>
  obstacles: Obstacle[]
  viasByNet: Map<string, Via[]>
  netByConnectionName?: ReadonlyMap<string, string>

  obstacleSHI: ObstacleSpatialHashIndex
  hdRouteSHI: HighDensityRouteSpatialIndex

  private createHdRouteSpatialIndex(): HighDensityRouteSpatialIndex {
    return new HighDensityRouteSpatialIndex([
      ...this.mergedViaHdRoutes,
      ...(this.input.otherHdRoutes ?? []),
    ])
  }

  constructor(private input: SameNetViaMergerSolverInput) {
    super()
    if (!input.connMap) {
      throw new Error("SameNetViaMergerSolver requires connMap")
    }

    this.input = {
      ...input,
      obstacles: createObjectsWithZLayers(
        input.obstacles.map(getClearanceObstacle),
        input.layerCount,
      ),
    }
    this.MAX_ITERATIONS = 1e6
    this.inputHdRoutes = this.input.inputHdRoutes
    this.mergedViaHdRoutes = structuredClone(this.inputHdRoutes)
    for (const route of this.mergedViaHdRoutes) this.dedupeRouteVias(route)
    this.unprocessedRoutes = [...this.input.inputHdRoutes]
    this.colorMap = this.input.colorMap
    this.outline = this.input.outline
    this.obstacles = this.input.obstacles

    this.obstacleSHI = new ObstacleSpatialHashIndex(
      "flatbush",
      this.input.obstacles,
    )
    this.hdRouteSHI = this.createHdRouteSpatialIndex()
    this.vias = []
    this.offendingVias = []
    this.connMap = input.connMap
    this.netByConnectionName = input.netByConnectionName

    this.viasByNet = new Map<string, Via[]>()

    this.rebuildVias()
  }

  private tryGetNetForRoute(route: HighDensityRoute): string | undefined {
    return (
      this.netByConnectionName?.get(route.connectionName) ??
      this.connMap.idToNetMap[route.connectionName] ??
      (route.rootConnectionName
        ? this.connMap.idToNetMap[route.rootConnectionName]
        : undefined)
    )
  }

  private obstacleIsSameNet(obstacle: Obstacle, via: Via): boolean {
    return obstacle.connectedTo.some(
      (connectedId) =>
        connectedId === via.net ||
        this.connMap.idToNetMap[connectedId] === via.net ||
        this.connMap.areIdsConnected(connectedId, via.net),
    )
  }

  private rebuildVias(): void {
    this.vias = []
    this.viasByNet = new Map<string, Via[]>()

    const addRouteVias = (
      route: HighDensityRoute,
      routeIndex: number,
      mutable: boolean,
    ) => {
      if (route.vias.length === 0) return
      const net = this.tryGetNetForRoute(route)
      if (!net) {
        if (!mutable) return
        throw new Error(
          `SameNetViaMergerSolver could not find net for route "${route.connectionName}"`,
        )
      }

      for (let j = 0; j < route.vias.length; j++) {
        const viaPoint = route.vias[j]
        const layers = [...new Set(route.route.map((p) => p.z))]
        if (layers.length === 0) {
          throw new Error(
            `SameNetViaMergerSolver found via on route "${route.connectionName}" with no route points`,
          )
        }

        const via: Via = {
          x: viaPoint.x,
          y: viaPoint.y,
          diameter: route.viaDiameter,
          net,
          layers,
          routeIndex,
          mutable:
            mutable &&
            !(
              this.input.preserveRouteEndpoints &&
              viaTransitionClusterTouchesRouteEndpoint(route, viaPoint)
            ),
        }
        this.vias.push(via)
        const list = this.viasByNet.get(via.net)
        if (list) list.push(via)
        else this.viasByNet.set(via.net, [via])
      }
    }

    for (let i = 0; i < this.mergedViaHdRoutes.length; i++) {
      addRouteVias(this.mergedViaHdRoutes[i]!, i, true)
    }
    for (let i = 0; i < (this.input.otherHdRoutes?.length ?? 0); i++) {
      addRouteVias(
        this.input.otherHdRoutes![i]!,
        this.mergedViaHdRoutes.length + i,
        false,
      )
    }
  }

  private getViaLocationKey(via: Via): string {
    return [via.net, via.x, via.y].join(":")
  }

  private dedupeRouteVias(route: HighDensityRoute): void {
    const seenViaLocations = new Set<string>()
    route.vias = route.vias.filter((via) => {
      const key = `${via.x}:${via.y}`
      if (seenViaLocations.has(key)) return false
      seenViaLocations.add(key)
      return true
    })
  }

  private viasAlreadyShareCopper({
    keep,
    remove,
  }: {
    keep: Via
    remove: Via
  }): boolean {
    // Reusing an existing contact cannot add a shortcut around fixed copper.
    const removeRoute = this.mergedViaHdRoutes[remove.routeIndex]
    if (
      removeRoute.vias.some(
        (via) => Math.hypot(via.x - keep.x, via.y - keep.y) < 1e-8,
      )
    )
      return true

    for (const route of this.input.otherHdRoutes ?? []) {
      if (this.tryGetNetForRoute(route) !== keep.net) continue
      for (let index = 1; index < route.route.length; index++) {
        const start = route.route[index - 1]!
        const end = route.route[index]!
        if (
          start.z !== end.z ||
          !keep.layers.includes(start.z) ||
          !remove.layers.includes(start.z)
        )
          continue
        if (
          pointToSegmentDistance(keep, start, end) < 1e-8 &&
          pointToSegmentDistance(remove, start, end) < 1e-8
        )
          return true
      }
    }
    return false
  }

  private getOffendingViaGroupsBatch(): ViaGroup[] {
    const groups: ViaGroup[] = []
    const touchedViaKeys = new Set<string>()
    const candidateGroups: ViaGroup[] = []

    const immutableNets = new Set<Via["net"]>()
    for (const route of this.input.otherHdRoutes ?? []) {
      const net = this.tryGetNetForRoute(route)
      if (net !== undefined) immutableNets.add(net)
    }

    for (const viasInNet of this.viasByNet.values()) {
      if (viasInNet.length < 2) continue

      const maxDiameter = Math.max(
        1e-6,
        ...viasInNet.map((via) => via.diameter),
      )
      const cellSize = maxDiameter
      const buckets = new Map<string, number[]>()
      const viasAtLocation = new Map<string, Via[]>()

      // Build stars instead of connected components so a via is only moved to
      // another via that directly overlaps or has a clear short same-net merge.
      for (let viaIndex = 0; viaIndex < viasInNet.length; viaIndex++) {
        const via = viasInNet[viaIndex]
        const locationKey = this.getViaLocationKey(via)
        const colocated = viasAtLocation.get(locationKey)
        if (colocated) colocated.push(via)
        else viasAtLocation.set(locationKey, [via])
        const cellX = Math.floor(via.x / cellSize)
        const cellY = Math.floor(via.y / cellSize)
        const bucketKey = `${cellX}:${cellY}`
        const bucket = buckets.get(bucketKey)
        if (bucket) bucket.push(viaIndex)
        else buckets.set(bucketKey, [viaIndex])
      }

      for (let viaIndex = 0; viaIndex < viasInNet.length; viaIndex++) {
        const keep = viasInNet[viaIndex]
        const shared =
          viasAtLocation.get(this.getViaLocationKey(keep))!.length > 1
        const cellX = Math.floor(keep.x / cellSize)
        const cellY = Math.floor(keep.y / cellSize)
        const neighborCellRadius = Math.ceil(NEAR_VIA_MERGE_DISTANCE_MULTIPLIER)
        const remove: Via[] = []

        for (let dx = -neighborCellRadius; dx <= neighborCellRadius; dx++) {
          for (let dy = -neighborCellRadius; dy <= neighborCellRadius; dy++) {
            const bucket = buckets.get(`${cellX + dx}:${cellY + dy}`)
            if (!bucket) continue

            for (const candidateIndex of bucket) {
              if (candidateIndex === viaIndex) continue

              const candidate = viasInNet[candidateIndex]
              if (!candidate.mutable) continue
              // Do not create a new junction around immutable copper.
              if (
                this.input.preserveOtherRouteTopology === true &&
                keep.routeIndex !== candidate.routeIndex &&
                immutableNets.has(keep.net) &&
                !this.viasAlreadyShareCopper({ keep, remove: candidate })
              ) {
                continue
              }

              const pairDx = keep.x - candidate.x
              const pairDy = keep.y - candidate.y
              const squaredDistance = pairDx * pairDx + pairDy * pairDy
              const directOverlapDistance =
                keep.diameter / 2 + candidate.diameter / 2
              // For a shared drill, measure the short link to the edge of its pad.
              const nearMergeDistance =
                directOverlapDistance * NEAR_VIA_MERGE_DISTANCE_MULTIPLIER +
                (shared ? keep.diameter / 2 : 0)

              // Co-located route entries already describe one physical via.
              if (squaredDistance === 0) continue

              if (
                squaredDistance <= nearMergeDistance * nearMergeDistance &&
                this.planMove({
                  viaToRemove: candidate,
                  viaKeep: keep,
                  shared,
                }) !== null
              ) {
                remove.push(candidate)
              }
            }
          }
        }

        // A shared physical via can only move when every attached route can
        // follow it. Moving a subset leaves the old site occupied and lets the
        // next pass move those same routes back, without eliminating a via.
        const removable = new Set(remove)
        const completeLocations = remove.filter(
          (via) =>
            (via.x === keep.x && via.y === keep.y) ||
            viasAtLocation
              .get(this.getViaLocationKey(via))!
              .every((attached) => attached.mutable && removable.has(attached)),
        )
        if (completeLocations.length > 0) {
          candidateGroups.push({ keep, remove: completeLocations, shared })
        }
      }
    }

    candidateGroups.sort((a, b) => {
      if (b.remove.length !== a.remove.length) {
        return b.remove.length - a.remove.length
      }
      if (a.keep.mutable !== b.keep.mutable) {
        return a.keep.mutable ? 1 : -1
      }
      if (b.keep.layers.length !== a.keep.layers.length) {
        return b.keep.layers.length - a.keep.layers.length
      }

      return a.keep.routeIndex - b.keep.routeIndex
    })

    for (const candidateGroup of candidateGroups) {
      const keepKey = this.getViaLocationKey(candidateGroup.keep)
      if (touchedViaKeys.has(keepKey)) continue

      const remove = candidateGroup.remove.filter(
        (viaToRemove) =>
          !touchedViaKeys.has(this.getViaLocationKey(viaToRemove)),
      )
      if (remove.length === 0) continue

      groups.push({
        keep: candidateGroup.keep,
        remove,
        shared: candidateGroup.shared,
      })
      touchedViaKeys.add(keepKey)
      for (const viaToRemove of remove) {
        touchedViaKeys.add(this.getViaLocationKey(viaToRemove))
      }
    }

    return groups
  }

  private planMove({
    viaToRemove,
    viaKeep,
    shared,
  }: {
    viaToRemove: Via
    viaKeep: Via
    shared: boolean
  }): RetainedAnchors | null {
    const route = this.mergedViaHdRoutes[viaToRemove.routeIndex]
    if (!route) {
      throw new Error(
        `SameNetViaMergerSolver could not find route for via at index ${viaToRemove.routeIndex}`,
      )
    }

    const clearance = this.input.clearance ?? OBSTACLE_MARGIN
    // The kept through-via already covers an equal or smaller disk. A wider
    // via adds copper on every layer, even where no wire is attached.
    if (viaToRemove.diameter > viaKeep.diameter) {
      for (let z = 0; z < this.input.layerCount; z++) {
        const center = { x: viaKeep.x, y: viaKeep.y, z }
        if (
          !this.isCopperClear({
            start: center,
            end: center,
            route,
            viaToRemove,
            searchMargin: viaToRemove.diameter / 2 + clearance,
          })
        )
          return null
      }
    }

    // Moving a via changes the attached wire segments. The line between
    // the old and new via centers is not the copper that will be emitted.
    const moved = getViaPointIndexes(route, viaToRemove)
    if (!moved.size)
      throw new Error(`Missing transition for via on "${route.connectionName}"`)
    const retained: RetainedAnchors = new Map()
    for (let i = 1; i < route.route.length; i++) {
      if (moved.has(i - 1) === moved.has(i)) continue
      const start = route.route[moved.has(i) ? i - 1 : i]!
      const z = start.z
      const end = { x: viaKeep.x, y: viaKeep.y, z }
      const traceThickness = Math.max(
        route.route[i - 1].traceThickness ?? route.traceThickness,
        route.route[i].traceThickness ?? route.traceThickness,
      )
      const searchMargin = traceThickness / 2 + clearance
      if (this.isCopperClear({ start, end, route, viaToRemove, searchMargin }))
        continue

      // Keep the old wire intact on this layer and extend it to an
      // existing shared drill only when the full extra segment is clear.
      const anchor = { x: viaToRemove.x, y: viaToRemove.y, z }
      if (
        !shared ||
        !this.isCopperClear({
          start: anchor,
          end,
          route,
          viaToRemove,
          searchMargin,
        })
      )
        return null
      if (moved.has(i)) retained.set(route.route[i], "before")
      else retained.set(route.route[i - 1], "after")
    }
    return retained
  }

  private isCopperClear({
    start,
    end,
    route,
    viaToRemove,
    searchMargin,
  }: {
    start: HighDensityRoute["route"][number]
    end: HighDensityRoute["route"][number]
    route: HighDensityRoute
    viaToRemove: Via
    searchMargin: number
  }): boolean {
    if (
      this.outline &&
      this.outline.length >= 3 &&
      doesSegmentCrossPolygonBoundary({
        start,
        end,
        polygon: this.outline,
        margin: searchMargin,
      })
    ) {
      return false
    }

    if (
      this.hdRouteSHI.hasConflictingRoutesForSegment(
        start,
        end,
        searchMargin,
        (other) =>
          other.connectionName === route.connectionName ||
          this.tryGetNetForRoute(other) === viaToRemove.net,
      )
    )
      return false

    const segmentBox = {
      centerX: (start.x + end.x) / 2,
      centerY: (start.y + end.y) / 2,
      width: Math.abs(start.x - end.x),
      height: Math.abs(start.y - end.y),
    }
    const obstacles = this.obstacleSHI.searchArea(
      segmentBox.centerX,
      segmentBox.centerY,
      segmentBox.width + searchMargin * 2,
      segmentBox.height + searchMargin * 2,
    )

    for (const obstacle of obstacles) {
      if (!obstacle.__zLayers) {
        throw new Error(
          `SameNetViaMergerSolver found obstacle without zLayers near via at (${viaToRemove.x}, ${viaToRemove.y})`,
        )
      }
      if (!obstacle.__zLayers.includes(start.z)) continue
      if (this.obstacleIsSameNet(obstacle, viaToRemove)) continue
      if (segmentToBoxMinDistance(start, end, obstacle) < searchMargin) {
        return false
      }
    }

    return true
  }

  private moveViaTo({
    viaToRemove,
    viaKeep,
    retained,
  }: {
    viaToRemove: Via
    viaKeep: Via
    retained: RetainedAnchors
  }): void {
    if (!viaToRemove.mutable) {
      throw new Error(
        "SameNetViaMergerSolver cannot mutate an immutable via anchor",
      )
    }
    const routeToUpdate = this.mergedViaHdRoutes[viaToRemove.routeIndex]
    if (!routeToUpdate) {
      throw new Error(
        `SameNetViaMergerSolver could not find route for via at index ${viaToRemove.routeIndex}`,
      )
    }

    const route = routeToUpdate.route
    const routePointIndexesToMove = getViaPointIndexes(
      routeToUpdate,
      viaToRemove,
    )
    let replacedVia = false
    // Another site on this route may already have inserted a point.
    // Match anchors by identity, then edit this run from the end.
    for (const index of [...routePointIndexesToMove].reverse()) {
      const point = route[index]
      const side = retained.get(point)
      route[index] = { ...point, x: viaKeep.x, y: viaKeep.y }
      if (side) route.splice(side === "before" ? index : index + 1, 0, point)
    }

    // Each route must retain its layer-transition via, even when the physical
    // drill is shared with immutable copper owned by another route.
    routeToUpdate.vias = routeToUpdate.vias.map((vx) => {
      if (vx.x !== viaToRemove.x || vx.y !== viaToRemove.y) return vx
      replacedVia = true
      return { x: viaKeep.x, y: viaKeep.y }
    })
    if (!replacedVia) {
      throw new Error(
        `SameNetViaMergerSolver could not find via at (${viaToRemove.x}, ${viaToRemove.y}) on route "${routeToUpdate.connectionName}"`,
      )
    }

    this.dedupeRouteVias(routeToUpdate)
  }

  _step(): void {
    const groups = this.getOffendingViaGroupsBatch()

    if (groups.length === 0) {
      this.solved = true
      return
    }

    let mergedViaCount = 0
    let mergedViaGroups = 0
    for (const group of groups) {
      // Earlier groups can move copper into another candidate's path.
      // Revalidate every attached wire before moving a shared site.
      const plans = group.remove.map((via) => ({
        via,
        retained: this.planMove({
          viaToRemove: via,
          viaKeep: group.keep,
          shared: group.shared,
        }),
      }))
      if (plans.some((plan) => plan.retained === null)) continue
      for (const { via, retained } of plans) {
        this.moveViaTo({
          viaToRemove: via,
          viaKeep: group.keep,
          retained: retained!,
        })
        mergedViaCount++
      }
      mergedViaGroups++
      this.hdRouteSHI = this.createHdRouteSpatialIndex()
    }
    this.rebuildVias()
    this.stats.mergedViaGroups = mergedViaGroups
    this.stats.mergedViaCount = mergedViaCount
  }

  getMergedViaHdRoutes(): HighDensityRoute[] | null {
    return this.mergedViaHdRoutes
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
        title: "Same Net Via Merger Solver",
      }

    // Visualize obstacles
    for (const obstacle of this.input.obstacles) {
      if (!obstacle.__zLayers) {
        throw new Error(
          `SameNetViaMergerSolver found obstacle without zLayers while visualizing`,
        )
      }

      let fillColor = "rgba(128, 128, 128, 0.2)" // Default faded gray
      const strokeColor = "rgba(128, 128, 128, 0.5)"
      const isOnLayer0 = obstacle.__zLayers.includes(0)
      const isOnLayer1 = obstacle.__zLayers.includes(1)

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
    for (const route of this.mergedViaHdRoutes) {
      // Skip routes with no points
      if (route.route.length === 0) continue

      const color = this.input.colorMap[route.connectionName]
      if (!color) {
        throw new Error(
          `SameNetViaMergerSolver could not find color for route "${route.connectionName}"`,
        )
      }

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
            strokeColor:
              current.z === 0 ? "rgba(255, 0, 0, 0.5)" : "rgba(0, 0, 255, 0.5)",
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
        if (!jumperGraphics.rects || !jumperGraphics.lines) {
          throw new Error(
            `SameNetViaMergerSolver expected jumper graphics for route "${route.connectionName}"`,
          )
        }
        visualization.rects.push(...jumperGraphics.rects)
        visualization.lines.push(...jumperGraphics.lines)
      }
    }

    return visualization
  }
}
