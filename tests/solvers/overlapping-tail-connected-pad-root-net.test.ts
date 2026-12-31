import { expect, test } from "bun:test"
import { ConnectivityMap } from "circuit-json-to-connectivity-map"
import { OverlappingTailRepair } from "../../lib/solvers/SimplifiedPathSolver/OverlappingTailRepair"
import type { OverlappingTail } from "../../lib/solvers/SimplifiedPathSolver/findOverlappingTail"
import type { HighDensityRoute } from "../../lib/types/high-density-types"
import type { Obstacle } from "../../lib/types"

const makeTail = (route: HighDensityRoute): OverlappingTail => {
  const points = route.route
  const length = points
    .slice(1)
    .reduce(
      (sum, p, i) => sum + Math.hypot(p.x - points[i]!.x, p.y - points[i]!.y),
      0,
    )
  return { route, start: 0, points, overlap: 0, length }
}

const buildScenario = (
  midPadConnectedTo: string[],
  connMap: ConnectivityMap,
) => {
  const routeA: HighDensityRoute = {
    connectionName: "netA_mst0",
    rootConnectionName: "netA",
    traceThickness: 0.1,
    viaDiameter: 0.3,
    vias: [],
    route: [
      { x: -1, y: 0, z: 0 },
      { x: 0, y: 0.5, z: 0 },
      { x: 1, y: 0, z: 0 },
    ],
  }
  const routeB: HighDensityRoute = {
    connectionName: "netB_mst0",
    rootConnectionName: "netB",
    traceThickness: 0.1,
    viaDiameter: 0.3,
    vias: [],
    route: [
      { x: -1, y: 1, z: 0 },
      { x: 0, y: 0.5, z: 0 },
      { x: 1, y: 1, z: 0 },
    ],
  }
  const blockerPad: Obstacle = {
    type: "rect",
    center: { x: 0, y: 0.5 },
    width: 0.3,
    height: 0.3,
    layers: ["top"],
    __zLayers: [0],
    connectedTo: ["blocker_net"],
  }
  // Intermediate pad on the first leg of routeA, away from start (-1,0) and end (1,0).
  const midPad: Obstacle = {
    type: "rect",
    center: { x: -0.5, y: 0.25 },
    width: 0.1,
    height: 0.1,
    layers: ["top"],
    __zLayers: [0],
    connectedTo: midPadConnectedTo,
  }
  const routes = [routeA, routeB]
  const repair = new OverlappingTailRepair({
    tails: [makeTail(routeA), makeTail(routeB)],
    routes,
    otherHdRoutes: [],
    obstacles: [blockerPad, midPad],
    connMap,
    clearance: 0.1,
  })
  return { routeA, routes, repair }
}

test("OverlappingTailRepair keeps a tail that crosses an intermediate pad connected via rootConnectionName", () => {
  const connMap = new ConnectivityMap({
    netA: ["netA", "pad_mid_A"],
    netB: ["netB"],
  })
  const { routeA, routes, repair } = buildScenario(["pad_mid_A"], connMap)
  repair.repair()
  // routeA must not be rerouted off its intermediate connected pad.
  expect(routes[0]).toBe(routeA)
})

test("OverlappingTailRepair keeps a tail that crosses an intermediate pad matching rootConnectionName directly", () => {
  const { routeA, routes, repair } = buildScenario(
    ["netA"],
    new ConnectivityMap({}),
  )
  repair.repair()
  expect(routes[0]).toBe(routeA)
})
