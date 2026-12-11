import { expect, test } from "bun:test"
import { type HighDensityRoute, PlanarViaPairRemovalSolver } from "../index"

test("steps a planar search and commits a via-pair removal only after validation", () => {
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
  const fixed = { ...route, connectionName: "fixed", route: [], vias: [] }
  for (const accept of [true, false]) {
    let steps = 0
    let checks = 0
    const solver = new PlanarViaPairRemovalSolver({
      bounds: { minX: 0, maxX: 6, minY: 0, maxY: 6 },
      minBoardEdgeClearance: 0.2,
      routes: [route],
      fixedRoutes: [fixed],
      targetViaCount: 0,
      isValid(candidate) {
        checks++
        expect(candidate[0]!.vias).toHaveLength(0)
        return accept
      },
      createPathSearch({
        routes,
        start,
        end,
        allowLayerChanges,
        getAdditionalEdgeCost,
      }) {
        expect(routes[1]).toBe(fixed)
        expect(allowLayerChanges).toBe(false)
        expect(getAdditionalEdgeCost(start, { ...end, y: 0.25 })).toBe(Infinity)
        return {
          solved: false,
          failed: false,
          stats: { nodesPopped: 0 },
          step() {
            steps++
            this.solved = ++this.stats.nodesPopped === 3
          },
          getOutput: () => [start, end],
        }
      },
    })
    while (!solver.solved && !solver.failed) {
      const previous = steps
      solver.step()
      expect(steps - previous).toBeLessThanOrEqual(1)
      if (steps < 3) expect(checks).toBe(0)
    }
    expect(checks).toBeGreaterThan(0)
    const output = solver.getOutput()[0]!
    expect(output.vias).toHaveLength(accept ? 0 : 2)
    expect(output.route[0]).toEqual(route.route[0])
    expect(output.route.at(-1)).toEqual(route.route.at(-1))
    expect(route.vias).toHaveLength(2)
  }
})
