import {
  DEFAULT_MAX_SHORTCUT_ADDED_LENGTH,
  getPathLength,
} from "./shortcut-length"
import {
  doSegmentsIntersect,
  segmentToSegmentMinDistance,
} from "@tscircuit/math-utils"
import type { HighDensityRoute } from "../../types/high-density-types"
import { isPointInOrOnPolygon } from "../../utils/polygonContainment"
import { BaseSolver } from "../BaseSolver"

type Bounds = { minX: number; maxX: number; minY: number; maxY: number }
type Point = { x: number; y: number }

type PlanarPathSearch = {
  step(): void
  solved: boolean
  failed: boolean
  error?: string | null
  stats: { nodesPopped: number }
  getOutput(): RoutePoint[] | null
}

type PlanarPathInput = {
  routes: HighDensityRoute[]
  routeIndex: number
  start: RoutePoint
  end: RoutePoint
  bounds: Bounds
  traceThickness: number
  maxNodes: number
  allowLayerChanges: false
  getAdditionalEdgeCost: (start: RoutePoint, end: RoutePoint) => number
}

type PlanarViaPairRemovalInput = {
  bounds: Bounds
  outline?: Point[]
  minBoardEdgeClearance: number
  routes: HighDensityRoute[]
  fixedRoutes: readonly HighDensityRoute[]
  targetViaCount: number
  createPathSearch: (input: PlanarPathInput) => PlanarPathSearch
  isValid: (routes: HighDensityRoute[]) => boolean
}

type RoutePoint = HighDensityRoute["route"][number]
type ViaPair = {
  routeIndex: number
  first: number
  second: number
  distance: number
}

// Keep each replacement local and share a fixed pathfinding budget.
const SEARCH_PADDING = DEFAULT_MAX_SHORTCUT_ADDED_LENGTH / 2
const MAX_SEARCH_CALLS = 700
const MAX_SEARCH_NODES = 350_000
const MAX_NODES_PER_SEARCH = 15_000

function getViaPairs(routes: HighDensityRoute[]): ViaPair[] {
  const pairs: ViaPair[] = []
  for (const [routeIndex, route] of routes.entries()) {
    if (route.jumpers?.length) continue
    let previous: number | undefined
    for (let index = 1; index < route.route.length; index++) {
      const before = route.route[index - 1]!
      const after = route.route[index]!
      if (before.z === after.z) continue
      if (previous !== undefined && route.route[previous - 1]!.z === after.z) {
        const first = route.route[previous]!
        const distance = Math.hypot(first.x - after.x, first.y - after.y)
        if (
          distance <= 2 * SEARCH_PADDING &&
          route.route
            .slice(previous, index)
            .every(
              (point) =>
                !point.pcb_port_id &&
                !point.terminalApproach &&
                !point.toNextSegmentType &&
                !point.insideJumperPad,
            ) &&
          !route.route[previous - 1]!.toNextSegmentType
        ) {
          pairs.push({ routeIndex, first: previous, second: index, distance })
        }
      }
      previous = index
    }
  }
  return pairs.sort((a, b) => a.distance - b.distance)
}

function getPlanarAnchors(
  points: RoutePoint[],
  index: number,
  direction: -1 | 1,
): number[] {
  const anchors = [index]
  let distance = 0
  let nextDistance = SEARCH_PADDING / 4
  for (let cursor = index; distance < SEARCH_PADDING; cursor += direction) {
    const a = points[cursor]!
    const b = points[cursor + direction]
    if (
      !b ||
      b.z !== a.z ||
      a.pcb_port_id ||
      a.terminalApproach ||
      a.toNextSegmentType ||
      b.toNextSegmentType ||
      a.insideJumperPad ||
      b.insideJumperPad
    ) {
      break
    }
    distance += Math.hypot(a.x - b.x, a.y - b.y)
    if (
      distance >= nextDistance ||
      b.pcb_port_id ||
      b.terminalApproach ||
      !points[cursor + 2 * direction]
    ) {
      anchors.push(cursor + direction)
      nextDistance += SEARCH_PADDING / 4
    }
  }
  return anchors
}

// Clearance checks exempt same-net copper. Check the new segments against
// one another and the retained approach on their layer before accepting a splice.
function createsSelfIntersection(
  points: RoutePoint[],
  start: number,
  end: number,
): boolean {
  for (let i = start; i < end; i++) {
    const a = points[i]!
    const b = points[i + 1]!
    for (let j = 0; j < points.length - 1; j++) {
      if (Math.abs(i - j) <= 1) continue
      const c = points[j]!
      const d = points[j + 1]!
      if (c.z !== a.z || d.z !== a.z) continue
      if (doSegmentsIntersect(a, b, c, d)) return true
    }
  }
  return false
}

/** Keep the current anchor pair and pathfinder alive across solver steps. */
function* removePlanarViaPairs({
  bounds: board,
  outline: boardOutline,
  minBoardEdgeClearance,
  routes: initialRoutes,
  fixedRoutes,
  targetViaCount,
  createPathSearch,
  isValid,
}: PlanarViaPairRemovalInput): Generator<void, HighDensityRoute[]> {
  const outline = boardOutline ?? [
    { x: board.minX, y: board.minY },
    { x: board.maxX, y: board.minY },
    { x: board.maxX, y: board.maxY },
    { x: board.minX, y: board.maxY },
  ]
  const edges = outline.map((a, i) => {
    const b = outline[(i + 1) % outline.length]!
    return {
      a,
      b,
      minX: Math.min(a.x, b.x),
      maxX: Math.max(a.x, b.x),
      minY: Math.min(a.y, b.y),
      maxY: Math.max(a.y, b.y),
    }
  })
  let routes = initialRoutes
  let viaCount = routes.reduce((count, route) => count + route.vias.length, 0)
  let callsLeft = MAX_SEARCH_CALLS
  let nodesLeft = MAX_SEARCH_NODES
  const changedRoutes = new Set<number>()
  for (const { routeIndex, first, second } of getViaPairs(routes)) {
    if (changedRoutes.has(routeIndex)) continue
    if (viaCount <= targetViaCount) break
    const route = routes[routeIndex]!
    const copper = fixedRoutes.length ? [...routes, ...fixedRoutes] : routes
    const existingPoints = route.route
    const firstVia = existingPoints[first]!
    const secondVia = existingPoints[second]!
    const replacedVias = [firstVia, secondVia]
    const vias = route.vias.filter(
      (via) =>
        !replacedVias.some((point) => point.x === via.x && point.y === via.y),
    )
    if (route.vias.length - vias.length !== 2) continue
    const starts = getPlanarAnchors(existingPoints, first - 1, -1)
    const ends = getPlanarAnchors(existingPoints, second, 1)
    search: for (const startIndex of starts) {
      const start = existingPoints[startIndex]!
      if (!isPointInOrOnPolygon(start, outline)) continue
      for (const endIndex of ends) {
        if (callsLeft <= 0 || nodesLeft <= 0) return routes
        const end = existingPoints[endIndex]!
        if (!isPointInOrOnPolygon(end, outline)) continue
        const traceThickness = existingPoints
          .slice(startIndex, endIndex + 1)
          .reduce(
            (width, point) => Math.max(width, point.traceThickness ?? 0),
            route.traceThickness,
          )
        const clearance = minBoardEdgeClearance + traceThickness / 2
        const edgeCost = (a: RoutePoint, b: RoutePoint): number => {
          const minX = Math.min(a.x, b.x) - clearance
          const maxX = Math.max(a.x, b.x) + clearance
          const minY = Math.min(a.y, b.y) - clearance
          const maxY = Math.max(a.y, b.y) + clearance
          for (const edge of edges) {
            if (
              edge.maxX < minX ||
              edge.minX > maxX ||
              edge.maxY < minY ||
              edge.minY > maxY
            ) {
              continue
            }
            if (segmentToSegmentMinDistance(a, b, edge.a, edge.b) < clearance) {
              return Infinity
            }
          }
          return 0
        }
        callsLeft--
        const minX = Math.min(start.x, end.x) - SEARCH_PADDING
        const minY = Math.min(start.y, end.y) - SEARCH_PADDING
        const maxX = Math.max(start.x, end.x) + SEARCH_PADDING
        const maxY = Math.max(start.y, end.y) + SEARCH_PADDING
        const search = createPathSearch({
          routes: copper,
          routeIndex,
          start,
          end,
          bounds: {
            minX: Math.max(board.minX, minX),
            minY: Math.max(board.minY, minY),
            maxX: Math.min(board.maxX, maxX),
            maxY: Math.min(board.maxY, maxY),
          },
          traceThickness,
          maxNodes: Math.min(nodesLeft, MAX_NODES_PER_SEARCH),
          allowLayerChanges: false,
          getAdditionalEdgeCost: edgeCost,
        })
        while (!search.solved && !search.failed) {
          search.step()
          yield
        }
        if (search.failed)
          throw new Error(search.error ?? "Planar path search failed")
        nodesLeft -= search.stats.nodesPopped
        const path = search.getOutput()
        if (!path || path.length < 2) continue
        const replaced = existingPoints.slice(startIndex, endIndex + 1)
        if (
          getPathLength(path) >
          getPathLength(replaced) + DEFAULT_MAX_SHORTCUT_ADDED_LENGTH
        )
          continue
        const points = [
          ...existingPoints.slice(0, startIndex),
          start,
          ...path.slice(1, -1),
          end,
          ...existingPoints.slice(endIndex + 1),
        ]
        if (
          createsSelfIntersection(
            points,
            startIndex,
            startIndex + path.length - 1,
          ) ||
          points.some(
            (point, index) =>
              index > 0 &&
              points[index - 1]!.z !== point.z &&
              replacedVias.some(
                (via) => via.x === point.x && via.y === point.y,
              ),
          )
        ) {
          continue
        }
        const candidate = [...routes]
        candidate[routeIndex] = {
          ...route,
          route: points,
          vias,
        }
        if (!isValid(candidate)) continue
        routes = candidate
        viaCount -= 2
        changedRoutes.add(routeIndex)
        break search
      }
    }
  }
  return routes
}

/** Replace local layer excursions with validated paths on the original layer. */
export class PlanarViaPairRemovalSolver extends BaseSolver {
  private readonly search: Generator<void, HighDensityRoute[]>
  private output?: HighDensityRoute[]

  constructor(input: PlanarViaPairRemovalInput) {
    super()
    this.search = removePlanarViaPairs(input)
    this.MAX_ITERATIONS = 100e6
  }

  override _step(): void {
    const result = this.search.next()
    if (result.done) {
      this.output = result.value
      this.solved = true
    }
  }

  getOutput(): HighDensityRoute[] {
    if (!this.output) throw new Error("Planar via removal is not complete")
    return this.output
  }
}
