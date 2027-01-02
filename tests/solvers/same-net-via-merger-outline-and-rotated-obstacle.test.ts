import { expect, test } from "bun:test"
import { ConnectivityMap } from "circuit-json-to-connectivity-map"
import {
  SameNetViaMergerSolver,
  type HighDensityRoute,
  type Obstacle,
} from "../../index"
import { doesSegmentCrossPolygonBoundary } from "../../lib/utils/polygonContainment"

const makeSignalAndAnchor = () => {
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
  return { signal, anchor }
}

test("SameNetViaMergerSolver does not merge vias across a concave board outline notch", () => {
  const { signal, anchor } = makeSignalAndAnchor()
  const outline = [
    { x: -1, y: -2.5 },
    { x: 1.5, y: -2.5 },
    { x: 1.5, y: 2.5 },
    { x: 0.35, y: 2.5 },
    { x: 0.35, y: 0.3 },
    { x: 0.25, y: 0.3 },
    { x: 0.25, y: 2.5 },
    { x: -1, y: 2.5 },
  ]
  const solver = new SameNetViaMergerSolver({
    inputHdRoutes: [signal],
    otherHdRoutes: [anchor],
    obstacles: [],
    outline,
    layerCount: 2,
    connMap: new ConnectivityMap({ net: ["signal", "fixed"] }),
    colorMap: {},
  })
  solver.solve()
  expect(solver.solved).toBeTrue()
  const merged = solver.getMergedViaHdRoutes()!
  expect(merged).toEqual([signal])
  for (let i = 1; i < merged[0]!.route.length; i++) {
    const start = merged[0]!.route[i - 1]!
    const end = merged[0]!.route[i]!
    if (start.z !== end.z) continue
    expect(
      doesSegmentCrossPolygonBoundary({
        start,
        end,
        polygon: outline,
        margin: signal.traceThickness / 2 + 0.1,
      }),
    ).toBeFalse()
  }
})

test("SameNetViaMergerSolver blocks merges that cross a rotated obstacle", () => {
  const { signal, anchor } = makeSignalAndAnchor()
  // Unrotated box sits at x=[0.85, 0.95], clear of the merged segment (0,2)->(0.6,0).
  // Rotated 90 deg, it spans x=[0.2, 1.6], y=[0.95, 1.05] and crosses (0.3, 1.0).
  const rotatedPad: Obstacle = {
    type: "rect",
    layers: ["top"],
    center: { x: 0.9, y: 1.0 },
    width: 0.1,
    height: 1.4,
    ccwRotationDegrees: 90,
    connectedTo: ["blocker"],
  }
  const solver = new SameNetViaMergerSolver({
    inputHdRoutes: [signal],
    otherHdRoutes: [anchor],
    obstacles: [rotatedPad],
    layerCount: 2,
    connMap: new ConnectivityMap({ net: ["signal", "fixed"] }),
    colorMap: {},
  })
  solver.solve()
  expect(solver.solved).toBeTrue()
  expect(solver.getMergedViaHdRoutes()).toEqual([signal])
  expect(rotatedPad.ccwRotationDegrees).toBe(90)
})

test("SameNetViaMergerSolver merges vias when outline and obstacles are clear", () => {
  const { signal, anchor } = makeSignalAndAnchor()
  const outline = [
    { x: -2, y: -3 },
    { x: 2, y: -3 },
    { x: 2, y: 3 },
    { x: -2, y: 3 },
  ]
  const solver = new SameNetViaMergerSolver({
    inputHdRoutes: [signal],
    otherHdRoutes: [anchor],
    obstacles: [],
    outline,
    layerCount: 2,
    connMap: new ConnectivityMap({ net: ["signal", "fixed"] }),
    colorMap: {},
  })
  solver.solve()
  expect(solver.solved).toBeTrue()
  expect(solver.getMergedViaHdRoutes()![0]!.vias).toEqual([{ x: 0.6, y: 0 }])
})
