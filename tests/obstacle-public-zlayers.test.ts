import { expect, test } from "bun:test"
import { ConnectivityMap } from "circuit-json-to-connectivity-map"
import { SingleSimplifiedPathSolver5 } from "lib/solvers/SimplifiedPathSolver/SingleSimplifiedPathSolver5_Deg45"
import { createObjectsWithZLayers } from "lib/utils/createObjectsWithZLayers"

test("createObjectsWithZLayers honors public zLayers without expanding to all copper layers", () => {
  const rawObstacles = [
    {
      type: "rect" as const,
      layers: [],
      zLayers: [0],
      center: { x: 1, y: 1 },
      width: 0.8,
      height: 0.8,
      connectedTo: ["foreign_top_pad"],
    },
  ]
  const normalized = createObjectsWithZLayers(rawObstacles, 4)
  expect(normalized[0]?.__zLayers).toEqual([0])

  const solver = new SingleSimplifiedPathSolver5({
    inputRoute: {
      connectionName: "net_bottom",
      traceThickness: 0.15,
      viaDiameter: 0.3,
      route: [
        { x: 0, y: 0, z: 3 },
        { x: 0, y: 2, z: 3 },
        { x: 2, y: 2, z: 3 },
      ],
      vias: [],
    },
    otherHdRoutes: [],
    obstacles: normalized,
    connMap: new ConnectivityMap({}),
    colorMap: {},
    outline: undefined,
  })
  solver.solve()
  expect(solver.solved).toBe(true)
  expect(
    solver.simplifiedRoute.route.some((pt) => pt.x === 0 && pt.y === 2),
  ).toBe(false)
  expect(solver.simplifiedRoute.route[0]).toEqual({ x: 0, y: 0, z: 3 })
  expect(solver.simplifiedRoute.route.at(-1)).toEqual({ x: 2, y: 2, z: 3 })
})
