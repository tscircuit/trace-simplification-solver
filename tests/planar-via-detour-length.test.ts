import { expect, test } from "bun:test"
import { type HighDensityRoute, PlanarViaPairRemovalSolver } from "../index"

test("planar detours respect the same added length limit as ordinary shortcuts", () => {
  const route: HighDensityRoute = {
    connectionName: "signal",
    traceThickness: 0.2,
    viaDiameter: 0.4,
    route: [
      { x: 1, y: 2, z: 0, pcb_port_id: "a" },
      { x: 2, y: 2, z: 0 },
      { x: 2, y: 2, z: 1 },
      { x: 3, y: 2, z: 1 },
      { x: 3, y: 2, z: 0 },
      { x: 4, y: 2, z: 0, pcb_port_id: "b" },
    ],
    vias: [
      { x: 2, y: 2 },
      { x: 3, y: 2 },
    ],
  }
  for (const height of [2, 2.1]) {
    const solver = new PlanarViaPairRemovalSolver({
      bounds: { minX: 0, maxX: 6, minY: 0, maxY: 6 },
      minBoardEdgeClearance: 0.2,
      routes: [route],
      fixedRoutes: [],
      targetViaCount: 0,
      isValid: () => true,
      createPathSearch: ({ start, end }) => ({
        solved: true,
        failed: false,
        stats: { nodesPopped: 1 },
        step() {},
        getOutput: () => [
          start,
          { ...start, y: start.y + height },
          { ...end, y: end.y + height },
          end,
        ],
      }),
    })
    solver.solve()
    expect(solver.getOutput()[0]!.vias).toHaveLength(height === 2 ? 0 : 2)
  }
})
