import { expect, test } from "bun:test"
import { ConnectivityMap } from "circuit-json-to-connectivity-map"
import { SameNetViaMergerSolver } from "lib/solvers/SameNetViaMergerSolver/SameNetViaMergerSolver"
import type { HighDensityRoute } from "lib/types/high-density-types"

const makeSameNetRoute = ({
  connectionName,
  x,
}: {
  connectionName: string
  x: number
}): HighDensityRoute => ({
  connectionName,
  rootConnectionName: "netA",
  traceThickness: 0.1,
  viaDiameter: 0.3,
  route: [
    { x, y: -0.5, z: 0 },
    { x, y: 0, z: 0 },
    { x, y: 0, z: 1 },
    { x, y: -0.5, z: 1 },
  ],
  vias: [{ x, y: 0 }],
})

const makeBlockingOtherNetRoute = (viaY: number): HighDensityRoute => ({
  connectionName: "netB_via",
  rootConnectionName: "netB",
  traceThickness: 0.1,
  viaDiameter: 0.6,
  route: [
    { x: 0.25, y: viaY + 0.5, z: 0 },
    { x: 0.25, y: viaY, z: 0 },
    { x: 0.25, y: viaY, z: 1 },
    { x: 0.25, y: viaY + 0.5, z: 1 },
  ],
  vias: [{ x: 0.25, y: viaY }],
})

test("same-net via merging does not cross an other-net via within via clearance", () => {
  const keepRoute = makeSameNetRoute({ connectionName: "netA_keep", x: 0 })
  const moveRoute = makeSameNetRoute({ connectionName: "netA_move", x: 0.5 })
  // Distance from segment (0,0)-(0.5,0) to (0.25, 0.25) is 0.25:
  // >= traceThickness/2 + other.traceThickness/2 (0.10)
  // <  traceThickness/2 + other.viaDiameter/2    (0.35)
  const blockingRoute = makeBlockingOtherNetRoute(0.25)

  const solver = new SameNetViaMergerSolver({
    inputHdRoutes: [keepRoute, moveRoute, blockingRoute],
    obstacles: [],
    colorMap: {},
    layerCount: 2,
    connMap: new ConnectivityMap({
      netA: [keepRoute.connectionName, moveRoute.connectionName],
      netB: [blockingRoute.connectionName],
    }),
  })

  solver.solve()

  expect(solver.failed).toBeFalse()
  const merged = solver.getMergedViaHdRoutes()!
  expect(merged[0]!.vias).toEqual([{ x: 0, y: 0 }])
  expect(merged[1]!.vias).toEqual([{ x: 0.5, y: 0 }])
})

test("same-net via merging still merges when other-net via is outside via clearance", () => {
  const keepRoute = makeSameNetRoute({ connectionName: "netA_keep", x: 0 })
  const moveRoute = makeSameNetRoute({ connectionName: "netA_move", x: 0.5 })
  // Distance 0.40 >= traceThickness/2 + other.viaDiameter/2 (0.35)
  const clearRoute = makeBlockingOtherNetRoute(0.4)

  const solver = new SameNetViaMergerSolver({
    inputHdRoutes: [keepRoute, moveRoute, clearRoute],
    obstacles: [],
    colorMap: {},
    layerCount: 2,
    connMap: new ConnectivityMap({
      netA: [keepRoute.connectionName, moveRoute.connectionName],
      netB: [clearRoute.connectionName],
    }),
  })

  solver.solve()

  expect(solver.failed).toBeFalse()
  const merged = solver.getMergedViaHdRoutes()!
  expect(merged[0]!.vias).toEqual([{ x: 0, y: 0 }])
  expect(merged[1]!.vias).toEqual([{ x: 0, y: 0 }])
})
