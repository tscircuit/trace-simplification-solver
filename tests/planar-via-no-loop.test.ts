import { expect, test } from "bun:test"
import { type HighDensityRoute, PlanarViaPairRemovalSolver } from "../index"

test("a same-layer detour cannot loop across its own retained approach", () => {
  const route: HighDensityRoute = {
    connectionName: "signal",
    traceThickness: 0.15,
    viaDiameter: 0.4,
    route: [
      { x: 1, y: 2, z: 0, pcb_port_id: "a" },
      { x: 3, y: 2, z: 0 },
      { x: 3, y: 2, z: 1 },
      { x: 4, y: 2, z: 1 },
      { x: 4, y: 2, z: 0 },
      { x: 5, y: 2, z: 0, pcb_port_id: "b" },
    ],
    vias: [
      { x: 3, y: 2 },
      { x: 4, y: 2 },
    ],
  }
  const solver = new PlanarViaPairRemovalSolver({
    bounds: { minX: 0, maxX: 6, minY: 0, maxY: 5 },
    minBoardEdgeClearance: 0.2,
    routes: [route],
    fixedRoutes: [],
    targetViaCount: 0,
    // Same-net copper can pass the caller's clearance check.
    isValid: () => true,
    createPathSearch: ({ start, end }) => ({
      solved: true,
      failed: false,
      stats: { nodesPopped: 1 },
      step() {},
      getOutput: () =>
        start.x === 3 && end.x === 4
          ? [start, { x: 2.5, y: 2.5, z: 0 }, { x: 2.5, y: 1.5, z: 0 }, end]
          : null,
    }),
  })
  solver.solve()
  expect(solver.getOutput()).toEqual([route])
})
