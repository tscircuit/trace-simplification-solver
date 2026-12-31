import { expect, test } from "bun:test"
import { segmentToBoxMinDistance } from "@tscircuit/math-utils"
import { ConnectivityMap } from "circuit-json-to-connectivity-map"
import { TraceSimplificationSolver, type Obstacle } from "../../index"

test("a shortcut cannot cut through the rotated end of a narrow pad", (): void => {
  const pad: Obstacle = {
    type: "rect",
    center: { x: 0, y: 0.48 },
    width: 1.2,
    height: 0.2,
    ccwRotationDegrees: 90,
    layers: ["top"],
    connectedTo: ["pad"],
  }
  const solver = new TraceSimplificationSolver({
    hdRoutes: [
      {
        connectionName: "signal",
        traceThickness: 0.1,
        viaDiameter: 0.3,
        vias: [],
        route: [
          { x: -1, y: 0, z: 0 },
          { x: -0.65, y: -0.35, z: 0 },
          { x: 0.65, y: -0.35, z: 0 },
          { x: 1, y: 0, z: 0 },
        ],
      },
    ],
    obstacles: [pad],
    connMap: new ConnectivityMap({}),
    colorMap: {},
    layerCount: 2,
    defaultViaDiameter: 0.3,
    useTraceWidthAwareClearance: true,
    enableVertexShortcuts: true,
  })
  solver.solve()
  expect(solver.solved).toBeTrue()
  const { route } = solver.simplifiedHdRoutes[0]!
  const verticalPad = { center: pad.center, width: 0.2, height: 1.2 }
  const distances = route
    .slice(1)
    .map((point, i) => segmentToBoxMinDistance(route[i]!, point, verticalPad))
  expect(Math.min(...distances)).toBeGreaterThanOrEqual(0.15)
  expect(pad.ccwRotationDegrees).toBe(90)
})
