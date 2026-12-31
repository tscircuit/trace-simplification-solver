import { expect, test } from "bun:test"
import { ConnectivityMap } from "circuit-json-to-connectivity-map"
import { SameNetViaMergerSolver, type HighDensityRoute } from "../../index"

const old = { x: -0.7, y: 0 }
const site = { x: 0, y: 0 }
const signal: HighDensityRoute = {
  connectionName: "signal",
  traceThickness: 0.1,
  viaDiameter: 0.6,
  vias: [old],
  route: [
    { x: old.x, y: 1, z: 0 },
    { ...old, z: 0 },
    { ...old, z: 3 },
    { x: old.x, y: -1, z: 3 },
  ],
}
const anchor: HighDensityRoute = {
  ...signal,
  connectionName: "anchor",
  viaDiameter: 0.3,
  vias: [site],
  route: [
    { ...site, z: 0 },
    { ...site, z: 3 },
  ],
}
// Each obstacle leaves 0.11 mm to the wider via. Neither touches a signal wire.
const innerTrace: HighDensityRoute = {
  ...anchor,
  connectionName: "inner-trace",
  vias: [],
  route: [
    { x: 0.46, y: -1, z: 1 },
    { x: 0.46, y: 1, z: 1 },
  ],
}
const otherVia: HighDensityRoute = {
  ...anchor,
  connectionName: "other-via",
  vias: [{ x: 0.56, y: 0 }],
  route: [
    { x: 0.56, y: 0, z: 0 },
    { x: 0.56, y: 0, z: 3 },
  ],
}
test.each([
  { foreign: innerTrace, clearance: 0.1, expected: site },
  { foreign: innerTrace, clearance: 0.127, expected: old },
  { foreign: otherVia, clearance: 0.1, expected: site },
  { foreign: otherVia, clearance: 0.127, expected: old },
])(
  "through-via clearance to $foreign.connectionName at $clearance mm",
  ({ foreign, clearance, expected }): void => {
    const solver = new SameNetViaMergerSolver({
      inputHdRoutes: [signal],
      otherHdRoutes: [anchor, foreign],
      obstacles: [],
      connMap: new ConnectivityMap({ net: ["signal", "anchor"] }),
      colorMap: {},
      layerCount: 4,
      clearance,
    })
    solver.solve()
    expect(solver.solved).toBeTrue()
    expect(solver.getMergedViaHdRoutes()![0]!.vias).toEqual([expected])
  },
)
