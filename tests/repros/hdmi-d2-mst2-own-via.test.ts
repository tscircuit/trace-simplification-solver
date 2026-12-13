import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { pointToSegmentDistance } from "@tscircuit/math-utils"
import { ConnectivityMap } from "circuit-json-to-connectivity-map"
import { TraceSimplificationSolver } from "lib/solvers/TraceSimplificationSolver/TraceSimplificationSolver"
import type { HighDensityRoute } from "lib/types/high-density-types"

const getMinimumOwnViaGap = (route: HighDensityRoute): number => {
  type Segment = {
    start: { x: number; y: number }
    end: { x: number; y: number }
    z: number
    startDistance: number
    endDistance: number
  }
  const segments: Segment[] = []
  let routeDistance = 0
  for (let index = 0; index < route.route.length - 1; index++) {
    const start = route.route[index]!
    const end = route.route[index + 1]!
    if (start.z !== end.z) continue
    const length = Math.hypot(end.x - start.x, end.y - start.y)
    if (length === 0) continue
    segments.push({
      start,
      end,
      z: start.z,
      startDistance: routeDistance,
      endDistance: routeDistance + length,
    })
    routeDistance += length
  }
  const reach = (route.viaDiameter + route.traceThickness) / 2
  let minimumGap = Number.POSITIVE_INFINITY
  for (const via of route.vias) {
    const viaIndex = route.route.findIndex(
      (point) => point.x === via.x && point.y === via.y,
    )
    if (viaIndex < 0) continue
    const viaLayers = new Set<number>(
      [
        route.route[Math.max(0, viaIndex - 1)]?.z,
        route.route[Math.min(route.route.length - 1, viaIndex + 1)]?.z,
      ].filter((layer): layer is number => layer !== undefined),
    )
    let viaDistance = 0
    for (let index = 0; index < viaIndex; index++) {
      const start = route.route[index]!
      const end = route.route[index + 1]!
      if (start.z === end.z)
        viaDistance += Math.hypot(end.x - start.x, end.y - start.y)
    }
    for (const segment of segments) {
      if (!viaLayers.has(segment.z)) continue
      const alongRouteGap = Math.max(
        segment.startDistance - viaDistance,
        viaDistance - segment.endDistance,
        0,
      )
      if (alongRouteGap <= reach) continue
      minimumGap = Math.min(
        minimumGap,
        pointToSegmentDistance(via, segment.start, segment.end) - reach,
      )
    }
  }
  return minimumGap
}

test("keeps the TMDS_D2P mst2 route clear of its own vias", () => {
  const fixture = JSON.parse(
    gunzipSync(
      readFileSync(
        new URL(
          "../../fixtures/hdmi-d2-mst2-own-via/input.json.gz",
          import.meta.url,
        ),
      ),
    ).toString("utf8"),
  )
  const terminalLayerIndicesByPcbPortId = new Map<string, Set<number>>(
    fixture.terminalLayerIndicesByPcbPortId.map(
      ([pcbPortId, layers]: [string, number[]]) => [pcbPortId, new Set(layers)],
    ),
  )
  const solver = new TraceSimplificationSolver({
    hdRoutes: fixture.hdRoutes,
    obstacles: fixture.obstacles,
    connMap: new ConnectivityMap({}),
    colorMap: {},
    outline: fixture.outline,
    defaultViaDiameter: fixture.defaultViaDiameter,
    layerCount: fixture.layerCount,
    minTraceToPadEdgeClearance: fixture.minTraceToPadEdgeClearance,
    minBoardEdgeClearance: fixture.minBoardEdgeClearance,
    otherHdRoutes: fixture.otherHdRoutes,
    netByConnectionName: new Map(fixture.netByConnectionName),
    enableCrossingViaReduction: fixture.enableCrossingViaReduction,
    preserveRouteEndpoints: fixture.preserveRouteEndpoints,
    useTraceWidthAwareClearance: fixture.useTraceWidthAwareClearance,
    enableVertexShortcuts: fixture.enableVertexShortcuts,
    terminalLayerIndicesByPcbPortId,
  })
  solver.solve()
  expect(solver.failed).toBe(false)
  const d2Route = solver.simplifiedHdRoutes.find(
    (route) =>
      route.connectionName ===
      "source_trace_19__source_trace_20__source_trace_21_mst2",
  )
  expect(d2Route).toBeDefined()
  expect(d2Route!.vias).toHaveLength(2)
  expect(getMinimumOwnViaGap(d2Route!)).toBeGreaterThanOrEqual(0)
  expect(solver.visualize()).toMatchGraphicsSvg(import.meta.path)
})
