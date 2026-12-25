import { expect, test } from "bun:test"
import { ConnectivityMap } from "circuit-json-to-connectivity-map"
import { SameNetViaMergerSolver, type HighDensityRoute } from "../../index"

test("extend a wire to a shared drill when pulling the wire sideways would hit a pad", (): void => {
  const site = { x: 0.8, y: 0 }
  const old = { x: 0, y: 0 }
  const signal: HighDensityRoute = {
    connectionName: "signal",
    traceThickness: 0.1,
    viaDiameter: 0.3,
    vias: [old],
    route: [
      { x: 0, y: 2, z: 0 },
      { ...old, z: 0 },
      { ...old, z: 1 },
      { x: 0, y: -2, z: 1 },
    ],
  }
  const anchor: HighDensityRoute = {
    ...signal,
    connectionName: "a",
    vias: [site],
    route: [
      { ...site, z: 0 },
      { ...site, z: 1 },
    ],
  }
  const solver = new SameNetViaMergerSolver({
    inputHdRoutes: [signal],
    otherHdRoutes: [anchor, { ...anchor, connectionName: "b" }],
    obstacles: [
      {
        type: "rect",
        layers: ["top"],
        center: { x: 0.4, y: 1 },
        width: 0.1,
        height: 0.1,
        connectedTo: ["other"],
      },
    ],
    layerCount: 2,
    connMap: new ConnectivityMap({ net: ["a", "b", "signal"] }),
    colorMap: {},
  })
  solver.solve()
  expect(solver.solved).toBeTrue()
  const [result] = solver.getMergedViaHdRoutes()!
  expect(result.vias).toEqual([site])
  expect(result.route).toEqual([
    { x: 0, y: 2, z: 0 },
    { ...old, z: 0 },
    { ...site, z: 0 },
    { ...site, z: 1 },
    { x: 0, y: -2, z: 1 },
  ])
})
