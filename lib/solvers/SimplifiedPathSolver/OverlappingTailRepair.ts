import {
  pointToBoxDistance,
  segmentToBoxMinDistance,
  pointToSegmentDistance,
} from "@tscircuit/math-utils"
import type { HighDensityRoute } from "../../types/high-density-types"

import { minimumDistanceBetweenSegments } from "../../utils/minimumDistanceBetweenSegments"
import { SingleSimplifiedPathSolver5 } from "./SingleSimplifiedPathSolver5_Deg45"
import { findClearTailPath } from "./findClearTailPath"

import type { OverlappingTail } from "./findOverlappingTail"
type Point = HighDensityRoute["route"][number]

type RepairOptions = Pick<
  ConstructorParameters<typeof SingleSimplifiedPathSolver5>[0],
  "obstacles" | "connMap" | "outline" | "minBoardEdgeClearance"
> & {
  tails: OverlappingTail[]
  routes: HighDensityRoute[]
  otherHdRoutes: readonly HighDensityRoute[]
  clearance: number
}

export class OverlappingTailRepair {
  constructor(private readonly options: RepairOptions) {}

  private touchesBranch(
    tail: OverlappingTail,
    peer: HighDensityRoute,
  ): boolean {
    const radius = tail.route.traceThickness / 2
    const start = tail.points[0]
    const end = tail.points.at(-1)!
    return tail.points.slice(1).some((b, i) => {
      const a = tail.points[i]
      if (
        peer.vias.some(
          (v) =>
            pointToSegmentDistance(v, a, b) <= radius + peer.viaDiameter / 2,
        )
      )
        return true
      return peer.route.some((d, j) => {
        const c = peer.route[j - 1]
        if (
          !c ||
          c.z !== a.z ||
          d.z !== a.z ||
          [start, end].some((q) =>
            [c, d].some((p) => p.x === q.x && p.y === q.y && p.z === q.z),
          )
        )
          return false
        const width = Math.max(
          c.traceThickness ?? peer.traceThickness,
          d.traceThickness ?? peer.traceThickness,
        )
        return minimumDistanceBetweenSegments(a, b, c, d) <= radius + width / 2
      })
    })
  }

  private sameNet(a: HighDensityRoute, b: HighDensityRoute): boolean {
    return [a.connectionName, a.rootConnectionName].some(
      (id) =>
        id !== undefined &&
        [b.connectionName, b.rootConnectionName].some(
          (peer) =>
            peer !== undefined &&
            (peer === id || this.options.connMap.areIdsConnected(id, peer)),
        ),
    )
  }
  private crossesConnectedPad(tail: OverlappingTail): boolean {
    const radius = tail.route.traceThickness / 2
    const [start] = tail.points
    const end = tail.points.at(-1)!
    const routeIds = [
      tail.route.connectionName,
      tail.route.rootConnectionName,
    ].filter((id): id is string => id !== undefined)
    return this.options.obstacles.some(
      (pad) =>
        pad.__zLayers?.includes(start.z) &&
        pointToBoxDistance(start, pad) > radius &&
        pointToBoxDistance(end, pad) > radius &&
        pad.connectedTo.some((id) =>
          routeIds.some(
            (routeId) =>
              id === routeId ||
              this.options.connMap.areIdsConnected(routeId, id),
          ),
        ) &&
        tail.points
          .slice(1)
          .some(
            (b, i) => segmentToBoxMinDistance(tail.points[i], b, pad) <= radius,
          ),
    )
  }
  private reroute(
    tail: OverlappingTail,
    {
      peers,
      peer,
      stage,
    }: {
      peers: HighDensityRoute[]
      peer: HighDensityRoute
      stage: "open" | "follow"
    },
  ): HighDensityRoute | null {
    const { connMap, clearance } = this.options

    // The first path can detour around a blocking via. For the second
    // path, sample near its original copper in the newly opened channel.
    const searchMargin = Math.min(
      tail.length / 4,
      (stage === "open" ? 8 : 3) * (clearance + tail.route.traceThickness / 2),
    )
    const solver = new SingleSimplifiedPathSolver5({
      inputRoute: { ...tail.route, route: tail.points },
      otherHdRoutes: [...peers, peer],
      obstacles: this.options.obstacles,
      connMap,
      colorMap: {},
      useTraceWidthAwareClearance: true,
      clearance,
      outline: this.options.outline,
      minBoardEdgeClearance: this.options.minBoardEdgeClearance,
      searchMargin,
    })
    const path = findClearTailPath({
      points: tail.points,
      solver,
      maxLength: tail.length,
      searchMargin,
      peerPoints: peer.route.filter((p) => p.z === tail.points[0].z),
      peerWidth: peer.traceThickness,
    })
    if (!path) return null
    return {
      ...tail.route,
      route: [...tail.route.route.slice(0, tail.start), ...path],
    }
  }
  repair(): void {
    const { tails, routes, otherHdRoutes, clearance } = this.options
    const ordered = tails
      .filter((tail) => !this.crossesConnectedPad(tail))
      .sort((a, b) => a.length - b.length)
    const repaired = new Set<OverlappingTail>()
    for (const [i, first] of ordered.entries()) {
      if (repaired.has(first)) continue
      for (const second of ordered.slice(i + 1)) {
        if (repaired.has(second)) continue
        const a = first.points[first.overlap]
        const b = second.points[second.overlap]
        if (
          a.z !== b.z ||
          minimumDistanceBetweenSegments(
            a,
            first.points[first.overlap + 1],
            b,
            second.points[second.overlap + 1],
          ) >
            2 * clearance +
              first.route.traceThickness +
              second.route.traceThickness ||
          this.sameNet(first.route, second.route)
        )
          continue
        const peers = [
          ...otherHdRoutes,
          ...routes.filter((r) => r !== first.route && r !== second.route),
        ]
        if (
          [first, second].some((t) =>
            peers.some(
              (p) => this.sameNet(t.route, p) && this.touchesBranch(t, p),
            ),
          )
        )
          continue
        // Keep the second route's fixed prefix and drills while searching.
        // Commit neither path unless both clear every stationary obstacle.
        const firstResult = this.reroute(first, {
          stage: "open",
          peers,
          peer: {
            ...second.route,
            route: second.route.route.slice(0, second.start + 1),
          },
        })
        if (!firstResult) continue
        const secondResult = this.reroute(second, {
          peers,
          peer: firstResult,
          stage: "follow",
        })
        if (!secondResult) continue
        routes[routes.indexOf(first.route)] = firstResult
        routes[routes.indexOf(second.route)] = secondResult
        repaired.add(first)
        repaired.add(second)
        break
      }
    }
  }
}
