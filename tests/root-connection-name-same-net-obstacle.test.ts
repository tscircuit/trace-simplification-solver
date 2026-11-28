import { expect, test } from "bun:test"
import { ConnectivityMap } from "circuit-json-to-connectivity-map"
import { SingleSimplifiedPathSolver5 } from "lib/solvers/SimplifiedPathSolver/SingleSimplifiedPathSolver5_Deg45"

test("SingleSimplifiedPathSolver5 recognizes same-net obstacles via rootConnectionName on split MST routes", () => {
  const solver = new SingleSimplifiedPathSolver5({
    inputRoute: {
      connectionName: "source_trace_0_mst1",
      rootConnectionName: "source_trace_0",
      traceThickness: 0.15,
      viaDiameter: 0.3,
      route: [
        { x: 0, y: 0, z: 0 },
        { x: 0, y: 2, z: 0 },
        { x: 2, y: 2, z: 0 },
      ],
      vias: [],
    },
    otherHdRoutes: [],
    obstacles: [
      {
        type: "rect",
        layers: ["top"],
        __zLayers: [0],
        center: { x: 0, y: 0 },
        width: 0.8,
        height: 0.8,
        connectedTo: ["pcb_smtpad_0"],
      },
    ],
    connMap: new ConnectivityMap({
      net0: ["source_trace_0", "pcb_smtpad_0"],
    }),
    colorMap: {},
    outline: undefined,
  })

  solver.solve()
  expect(solver.solved).toBe(true)
  expect(
    solver.simplifiedRoute.route.some((pt) => pt.x === 0 && pt.y === 2),
  ).toBe(false)
  expect(solver.simplifiedRoute.route[0]).toEqual({ x: 0, y: 0, z: 0 })
  expect(solver.simplifiedRoute.route.at(-1)).toEqual({ x: 2, y: 2, z: 0 })
})
