import { pointToBoxDistance } from "@tscircuit/math-utils"
import { expect, test } from "bun:test"
import { ConnectivityMap } from "circuit-json-to-connectivity-map"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { stackSvgsHorizontally } from "stack-svgs"
import {
  SameNetViaMergerSolver,
  type HighDensityRoute,
  type Obstacle,
} from "../../index"

const site = { x: 0, y: 0 }
const old = { x: -1.2, y: 0 }
const signal: HighDensityRoute = {
  connectionName: "signal",
  viaDiameter: 0.6,
  traceThickness: 0.1,
  vias: [old],
  route: [
    { x: old.x, y: 0.7, z: 0 },
    { ...old, z: 0 },
    { ...old, z: 1 },
    { x: old.x, y: -0.7, z: 1 },
  ],
}
const anchor: HighDensityRoute = {
  ...signal,
  connectionName: "a",
  viaDiameter: 0.3,
  vias: [site],
  route: [
    { ...site, z: 0 },
    { ...site, z: 1 },
  ],
}
const runWithPadAt = (padX: number) => {
  const pad: Obstacle = {
    type: "rect",
    center: { x: padX, y: 0 },
    width: 0.2,
    height: 0.5,
    layers: ["top"],
    connectedTo: ["foreign"],
  }
  const solver = new SameNetViaMergerSolver({
    inputHdRoutes: [signal],
    otherHdRoutes: [anchor, { ...anchor, connectionName: "b" }],
    obstacles: [pad],
    layerCount: 2,
    connMap: new ConnectivityMap({ net: ["signal", "a", "b"] }),
    colorMap: { signal: "red" },
  })
  solver.solve()
  const [result] = solver.getMergedViaHdRoutes()!
  const gap = Math.min(
    pointToBoxDistance(site, pad) - anchor.viaDiameter / 2,
    pointToBoxDistance(result.vias[0]!, pad) - result.viaDiameter / 2,
  )
  const graphics = solver.visualize()
  graphics.circles!.push({
    center: site,
    radius: anchor.viaDiameter / 2,
    fill: "#6944a3",
  })
  graphics.texts = [
    {
      x: -0.45,
      y: 0.96,
      fontSize: 0.095,
      text: `Pad gap  ${gap.toFixed(2)} mm`,
    },
    { x: -0.45, y: -0.96, fontSize: 0.08, text: "Minimum  0.10 mm" },
  ]
  const svg = getSvgFromGraphicsObject(graphics, {
    backgroundColor: "white",
    hideInlineLabels: true,
    includeTextLabels: false,
    svgWidth: 400,
    svgHeight: 390,
  })
  return { solver, result, gap, svg }
}

test("a wider via must clear the pad when joining a shared drill", async (): Promise<void> => {
  const blocked = runWithPadAt(0.4)
  const boundary = runWithPadAt(0.5)
  expect(blocked.solver.solved).toBeTrue()
  expect(boundary.solver.solved).toBeTrue()
  expect(blocked.result.vias).toEqual([old])
  expect(blocked.gap).toBeCloseTo(0.15, 10)
  expect(boundary.result.vias).toEqual([site])
  expect(boundary.gap).toBeCloseTo(0.1, 10)
  await expect(
    stackSvgsHorizontally([blocked.svg, boundary.svg], { gap: 12 }),
  ).toMatchSvgSnapshot(import.meta.path)
})
