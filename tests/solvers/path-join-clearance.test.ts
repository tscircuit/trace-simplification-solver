import { expect, test } from "bun:test"
import { ConnectivityMap } from "circuit-json-to-connectivity-map"
import { SingleSimplifiedPathSolver5 } from "../../lib/solvers/SimplifiedPathSolver/SingleSimplifiedPathSolver5_Deg45"

test("adjoining shortcuts turn in 45° steps without cutting through the pad", () => {
  const signal = [
    { x: 1, y: 0, z: 0 },
    { x: 0, y: 1, z: 0 },
    { x: 0, y: 4, z: 0 },
    { x: 3, y: 4, z: 0 },
    { x: 4, y: 3, z: 0 },
  ]
  const solver = new SingleSimplifiedPathSolver5({
    isFinalPass: true,
    inputRoute: {
      connectionName: "signal",
      traceThickness: 0.15,
      viaDiameter: 0.5,
      vias: [],
      route: signal,
    },
    otherHdRoutes: [],
    obstacles: [
      {
        type: "rect",
        center: { x: 2, y: 2 },
        width: 2,
        height: 2.5,
        layers: ["top"],
        __zLayers: [0],
        connectedTo: [],
      },
    ],
    connMap: new ConnectivityMap({}),
    colorMap: {},
  })

  solver.solve()
  expect(solver.solved).toBeTrue()
  const { route } = solver.simplifiedRoute
  expect(route[0]).toEqual(signal[0])
  expect(route.at(-1)).toEqual(signal.at(-1))
  expect(solver.isValidPath(route)).toBeTrue()
  for (let i = 1; i < route.length - 1; i++) {
    const [a, b, c] = route.slice(i - 1, i + 2)
    const incoming = Math.atan2(b.y - a.y, b.x - a.x)
    const outgoing = Math.atan2(c.y - b.y, c.x - b.x)
    expect(Math.cos(outgoing - incoming)).toBeGreaterThanOrEqual(
      Math.SQRT1_2 - 1e-9,
    )
  }
})
