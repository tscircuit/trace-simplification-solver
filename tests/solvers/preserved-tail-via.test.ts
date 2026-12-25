import { expect, test } from "bun:test"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { ConnectivityMap } from "circuit-json-to-connectivity-map"
import { SingleSimplifiedPathSolver5 } from "../../index"

test("terminal drill on a short blocked fanout", async (): Promise<void> => {
  const via = { x: 0.2, y: 0.2 }
  const solver = new SingleSimplifiedPathSolver5({
    inputRoute: {
      connectionName: "fanout",
      traceThickness: 0.1,
      viaDiameter: 0.45,
      vias: [via],
      route: [
        { x: 0, y: 1.576, z: 0 },
        { x: 0, y: 0.4, z: 0 },
        { ...via, z: 0 },
        { ...via, z: 1 },
      ],
    },
    otherHdRoutes: [],
    obstacles: [
      {
        type: "rect",
        layers: ["top"],
        __zLayers: [0],
        center: { x: 0.15, y: 1.3 },
        width: 0.08,
        height: 0.1,
        connectedTo: ["other"],
      },
    ],
    connMap: new ConnectivityMap({}),
    colorMap: {},
    useTraceWidthAwareClearance: true,
  })
  solver.solve()
  expect(solver.solved).toBeTrue()
  expect(solver.simplifiedRoute.route.slice(-2)).toEqual([
    { ...via, z: 0 },
    { ...via, z: 1 },
  ])
  expect(solver.simplifiedRoute.vias).toEqual([via])
  const graphics = solver.getVisualsForNewRouteAndObstacles()
  graphics.points = []
  graphics.texts = [
    { x: 0.1, y: 1.75, fontSize: 0.08, text: "Top to bottom" },
    {
      x: 0.1,
      y: -0.18,
      fontSize: 0.08,
      text: `Vias retained  ${solver.simplifiedRoute.vias.length} / 1`,
    },
  ]
  await expect(
    getSvgFromGraphicsObject(graphics, {
      backgroundColor: "white",
      hideInlineLabels: true,
      includeTextLabels: false,
      svgWidth: 480,
      svgHeight: 480,
    }),
  ).toMatchSvgSnapshot(import.meta.path)
})
