import { expect, test } from "bun:test"
import { ConnectivityMap } from "circuit-json-to-connectivity-map"
import { SameNetViaMergerSolver, type HighDensityRoute } from "../../index"

test("a clear line between via centers cannot justify moving a wire through a pad", (): void => {
  const signal: HighDensityRoute = {
    connectionName: "signal",
    traceThickness: 0.1,
    viaDiameter: 0.3,
    vias: [{ x: 0, y: 0 }],
    route: [
      { x: 0, y: 2, z: 0 },
      { x: 0, y: 0, z: 0 },
      { x: 0, y: 0, z: 1 },
      { x: 0, y: -2, z: 1 },
    ],
  }
  const anchor: HighDensityRoute = {
    ...signal,
    connectionName: "fixed",
    vias: [{ x: 0.6, y: 0 }],
    route: [
      { x: 0.6, y: 0, z: 0 },
      { x: 0.6, y: 0, z: 1 },
    ],
  }
  // The replacement from (0, 2) to (0.6, 0) would cross this pad.
  const solver = new SameNetViaMergerSolver({
    inputHdRoutes: [signal],
    otherHdRoutes: [anchor],
    obstacles: [
      {
        type: "rect",
        layers: ["top"],
        center: { x: 0.3, y: 1 },
        width: 0.1,
        height: 0.1,
        connectedTo: ["blocker"],
      },
    ],
    layerCount: 2,
    connMap: new ConnectivityMap({ net: ["signal", "fixed"] }),
    colorMap: {},
  })
  solver.solve()
  expect(solver.solved).toBeTrue()
  expect(solver.getMergedViaHdRoutes()).toEqual([signal])
})
