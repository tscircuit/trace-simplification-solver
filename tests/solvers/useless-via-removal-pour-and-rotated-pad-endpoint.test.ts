import { expect, test } from "bun:test"
import { ConnectivityMap } from "circuit-json-to-connectivity-map"
import { UselessViaRemovalSolver } from "lib/solvers/UselessViaRemovalSolver/UselessViaRemovalSolver"
import type { Obstacle } from "lib/types"

const makeObstacle = (spec: Omit<Obstacle, "type">): Obstacle => ({
  type: "rect",
  ...spec,
})

test("preserves SMD escape vias over same-net pours and respects rotated pad terminal bounds", () => {
  const pourEscapeSolver = new UselessViaRemovalSolver({
    unsimplifiedHdRoutes: [
      {
        connectionName: "gnd_escape",
        rootConnectionName: "gnd_net",
        traceThickness: 0.15,
        viaDiameter: 0.3,
        route: [
          { x: 0, y: 0, z: 0 },
          { x: 0.6, y: 0, z: 0 },
          { x: 0.6, y: 0, z: 1 },
          { x: 2, y: 0, z: 1 },
        ],
        vias: [{ x: 0.6, y: 0 }],
      },
    ],
    obstacles: [
      makeObstacle({
        layers: ["top"],
        center: { x: 0, y: 0 },
        width: 0.4,
        height: 0.4,
        connectedTo: ["gnd_net"],
      }),
      makeObstacle({
        layers: ["bottom"],
        center: { x: 0, y: 0 },
        width: 10,
        height: 10,
        isCopperPour: true,
        connectedTo: ["gnd_net"],
      }),
    ],
    colorMap: {},
    layerCount: 2,
    connMap: new ConnectivityMap({ gnd: ["gnd_net"] }),
  })
  pourEscapeSolver.solve()
  const [pourRoute] = pourEscapeSolver.getOptimizedHdRoutes() ?? []
  if (!pourRoute) {
    throw new Error("Expected optimized route from pourEscapeSolver")
  }
  expect(pourRoute.vias).toEqual([{ x: 0.6, y: 0 }])
  expect(pourRoute.route[0]?.z).toBe(0)

  const rotatedMultilayerPad = makeObstacle({
    layers: ["top", "bottom"],
    center: { x: 0, y: 0 },
    width: 0.4,
    height: 1.8,
    ccwRotationDegrees: 90,
    connectedTo: ["sig_net"],
  })

  const rotatedPadSolver = new UselessViaRemovalSolver({
    unsimplifiedHdRoutes: [
      {
        connectionName: "sig_escape",
        rootConnectionName: "sig_net",
        traceThickness: 0.15,
        viaDiameter: 0.3,
        route: [
          { x: 0.75, y: 0, z: 0 },
          { x: 1.5, y: 0, z: 0 },
          { x: 1.5, y: 0, z: 1 },
          { x: 2.5, y: 0, z: 1 },
        ],
        vias: [{ x: 1.5, y: 0 }],
      },
    ],
    obstacles: [rotatedMultilayerPad],
    colorMap: {},
    layerCount: 2,
    connMap: new ConnectivityMap({ sig: ["sig_net"] }),
  })
  rotatedPadSolver.solve()
  const [rotatedRoute] = rotatedPadSolver.getOptimizedHdRoutes() ?? []
  if (!rotatedRoute) {
    throw new Error("Expected optimized route from rotatedPadSolver")
  }
  expect(rotatedRoute.vias).toEqual([])
  expect(rotatedRoute.route.every((point) => point.z === 1)).toBe(true)

  const offAxisSolver = new UselessViaRemovalSolver({
    unsimplifiedHdRoutes: [
      {
        connectionName: "sig_off_axis",
        rootConnectionName: "sig_net",
        traceThickness: 0.15,
        viaDiameter: 0.3,
        route: [
          { x: 0, y: 0.75, z: 0 },
          { x: 1.5, y: 0.75, z: 0 },
          { x: 1.5, y: 0.75, z: 1 },
          { x: 2.5, y: 0.75, z: 1 },
        ],
        vias: [{ x: 1.5, y: 0.75 }],
      },
    ],
    obstacles: [
      rotatedMultilayerPad,
      makeObstacle({
        layers: ["top"],
        center: { x: 0, y: 0.75 },
        width: 0.3,
        height: 0.3,
        connectedTo: ["sig_net"],
      }),
    ],
    colorMap: {},
    layerCount: 2,
    connMap: new ConnectivityMap({ sig: ["sig_net"] }),
  })
  offAxisSolver.solve()
  const [offAxisRoute] = offAxisSolver.getOptimizedHdRoutes() ?? []
  if (!offAxisRoute) {
    throw new Error("Expected optimized route from offAxisSolver")
  }
  expect(offAxisRoute.vias).toEqual([{ x: 1.5, y: 0.75 }])
  expect(offAxisRoute.route[0]?.z).toBe(0)
})
