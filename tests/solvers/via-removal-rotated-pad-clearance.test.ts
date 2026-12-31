import { expect, test } from "bun:test"
import { segmentToBoxMinDistance } from "@tscircuit/math-utils"
import { ConnectivityMap } from "circuit-json-to-connectivity-map"
import {
  TraceSimplificationSolver,
  UselessViaRemovalSolver,
  type HighDensityRoute,
  type Obstacle,
} from "../../index"

const createDetourRouteUnderTopPad = (): HighDensityRoute => ({
  connectionName: "signal",
  traceThickness: 0.1,
  viaDiameter: 0.3,
  vias: [
    { x: -1, y: 0 },
    { x: 1, y: 0 },
  ],
  route: [
    { x: -1.6, y: 0, z: 0 },
    { x: -1, y: 0, z: 0 },
    { x: -1, y: 0, z: 1 },
    { x: 1, y: 0, z: 1 },
    { x: 1, y: 0, z: 0 },
    { x: 1.6, y: 0, z: 0 },
  ],
})

const minTopSegmentDistanceToBox = (
  route: HighDensityRoute["route"],
  box: { center: { x: number; y: number }; width: number; height: number },
): number => {
  const distances: number[] = []
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1]!
    const b = route[i]!
    if (a.z !== 0 || b.z !== 0) continue
    distances.push(segmentToBoxMinDistance(a, b, box))
  }
  return Math.min(...distances)
}

test("TraceSimplificationSolver preserves via clearance to a 90-degree rotated pad when preserveRouteEndpoints is unset", () => {
  // Unrotated box (1.2 x 0.2 at y=0.48) spans y=[0.38, 0.58] and appears clear of y=0,
  // while the rotated 90-degree pad (0.2 x 1.2) spans y=[-0.12, 1.08] and crosses y=0.
  const pad: Obstacle = {
    type: "rect",
    center: { x: 0, y: 0.48 },
    width: 1.2,
    height: 0.2,
    ccwRotationDegrees: 90,
    layers: ["top"],
    connectedTo: ["other_net"],
  }
  const solver = new TraceSimplificationSolver({
    hdRoutes: [createDetourRouteUnderTopPad()],
    obstacles: [pad],
    connMap: new ConnectivityMap({
      net_signal: ["signal"],
      net_other: ["other_net"],
    }),
    colorMap: {},
    layerCount: 2,
    defaultViaDiameter: 0.3,
    useTraceWidthAwareClearance: true,
    enableVertexShortcuts: true,
  })
  solver.solve()
  expect(solver.solved).toBeTrue()

  const { route } = solver.simplifiedHdRoutes[0]!
  const rotatedPadBox = { center: pad.center, width: 0.2, height: 1.2 }
  expect(
    minTopSegmentDistanceToBox(route, rotatedPadBox),
  ).toBeGreaterThanOrEqual(0.15)
  expect(pad.ccwRotationDegrees).toBe(90)
})

test("UselessViaRemovalSolver directly preserves a via-pair detour under a 90-degree rotated pad", () => {
  const pad: Obstacle = {
    type: "rect",
    center: { x: 0, y: 0.48 },
    width: 1.2,
    height: 0.2,
    ccwRotationDegrees: 90,
    layers: ["top"],
    connectedTo: ["other_net"],
  }
  const solver = new UselessViaRemovalSolver({
    unsimplifiedHdRoutes: [createDetourRouteUnderTopPad()],
    obstacles: [pad],
    connMap: new ConnectivityMap({}),
    colorMap: {},
    layerCount: 2,
    sectionClearance: 0.1,
  })
  solver.solve()
  expect(solver.solved).toBeTrue()

  const optimized = solver.getOptimizedHdRoutes()![0]!
  const rotatedPadBox = { center: pad.center, width: 0.2, height: 1.2 }
  expect(
    minTopSegmentDistanceToBox(optimized.route, rotatedPadBox),
  ).toBeGreaterThanOrEqual(0.15)
  expect(optimized.vias.length).toBeGreaterThanOrEqual(2)
  expect(pad.ccwRotationDegrees).toBe(90)
})

test("UselessViaRemovalSolver respects a 45-degree rotated pad when removing vias", () => {
  // At 45 deg, a 1.4 x 0.2 rect centered at y=0.45 extends down to y ~= -0.116.
  const pad: Obstacle = {
    type: "rect",
    center: { x: 0, y: 0.45 },
    width: 1.4,
    height: 0.2,
    ccwRotationDegrees: 45,
    layers: ["top"],
    connectedTo: ["other_net"],
  }
  const solver = new UselessViaRemovalSolver({
    unsimplifiedHdRoutes: [createDetourRouteUnderTopPad()],
    obstacles: [pad],
    connMap: new ConnectivityMap({}),
    colorMap: {},
    layerCount: 2,
    sectionClearance: 0.1,
  })
  solver.solve()
  expect(solver.solved).toBeTrue()

  const optimized = solver.getOptimizedHdRoutes()![0]!
  // Route must keep its bottom-layer detour rather than collapsing onto z=0 through the pad.
  expect(optimized.route.some((p) => p.z === 1)).toBeTrue()
  expect(optimized.vias.length).toBeGreaterThanOrEqual(2)
})
