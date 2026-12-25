import { expect, test } from "bun:test"
import { pointToSegmentDistance } from "@tscircuit/math-utils"
import { ConnectivityMap } from "circuit-json-to-connectivity-map"
import { SingleSimplifiedPathSolver5 } from "lib/solvers/SimplifiedPathSolver/SingleSimplifiedPathSolver5_Deg45"

test("a blocked minimum step follows the short corner beside a via", (): void => {
  const via = { x: 0, y: 0 }
  const solver = new SingleSimplifiedPathSolver5({
    inputRoute: {
      connectionName: "signal",
      traceThickness: 0.1,
      viaDiameter: 0.3,
      vias: [],
      route: [
        { x: 0.06, y: 0.29, z: 0 },
        { x: 0.12, y: 0.29, z: 0 },
        { x: 0.29, y: 0.12, z: 0 },
        { x: 0.29, y: -0.1, z: 0 },
        { x: 0.89, y: -0.7, z: 0 },
      ],
    },
    otherHdRoutes: [
      {
        connectionName: "peer",
        traceThickness: 0.1,
        viaDiameter: 0.3,
        vias: [via],
        route: [
          { ...via, z: 0 },
          { ...via, z: 1 },
        ],
      },
    ],
    obstacles: [],
    connMap: new ConnectivityMap({}),
    colorMap: {},
    useTraceWidthAwareClearance: true,
  })
  solver.solve()
  expect(solver.solved).toBeTrue()
  // A 0.25 mm step rounded past the first corner, leaving only 0.069 mm.
  const { route } = solver.simplifiedRoute
  const gaps = route
    .slice(1)
    .map(
      (point, i) => pointToSegmentDistance(via, route[i]!, point) - 0.05 - 0.15,
    )
  expect(Math.min(...gaps)).toBeGreaterThanOrEqual(0.0889)
})
