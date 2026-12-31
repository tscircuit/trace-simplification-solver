import { segmentToBoxMinDistance } from "@tscircuit/math-utils"
import { expect, test } from "bun:test"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { ConnectivityMap } from "circuit-json-to-connectivity-map"
import { TraceSimplificationSolver, type Obstacle } from "../../index"

test.each([0.1265, 0.127])(
  "shortcut with a %s mm gap and a 0.127 mm minimum",
  async (gap): Promise<void> => {
    const minimum = 0.127
    const pad: Obstacle = {
      type: "rect",
      center: { x: 0, y: 0.1 + 0.05 + gap },
      width: 0.2,
      height: 0.2,
      layers: ["top"],
      connectedTo: ["pad"],
    }
    const solver = new TraceSimplificationSolver({
      hdRoutes: [
        {
          connectionName: "signal",
          traceThickness: 0.1,
          viaDiameter: 0.3,
          vias: [],
          route: [
            { x: -1, y: 0, z: 0 },
            { x: -0.9, y: -0.1, z: 0 },
            { x: 0.9, y: -0.1, z: 0 },
            { x: 1, y: 0, z: 0 },
          ],
        },
      ],
      obstacles: [pad],
      connMap: new ConnectivityMap({}),
      colorMap: {},
      layerCount: 2,
      defaultViaDiameter: 0.3,
      useTraceWidthAwareClearance: true,
      enableVertexShortcuts: true,
      minTraceToPadEdgeClearance: minimum,
    })
    solver.solve()
    expect(solver.solved).toBeTrue()
    const { route, traceThickness } = solver.simplifiedHdRoutes[0]!
    const actualGap = Math.min(
      ...route
        .slice(1)
        .map(
          (end, i) =>
            segmentToBoxMinDistance(route[i]!, end, pad) - traceThickness / 2,
        ),
    )
    if (gap === minimum) {
      expect(route).toHaveLength(2)
      return
    }
    expect(actualGap).toBeGreaterThanOrEqual(minimum)
    expect(route.length).toBeGreaterThan(2)
    const graphics = solver.visualize()
    graphics.texts = [
      {
        x: 0,
        y: 0.52,
        fontSize: 0.065,
        text: `Pad gap  ${actualGap.toFixed(4)} mm    /    Minimum  ${minimum} mm`,
      },
      { x: 0, y: -0.24, fontSize: 0.05, text: "Top copper" },
    ]
    await expect(
      getSvgFromGraphicsObject(graphics, {
        backgroundColor: "white",
        hideInlineLabels: true,
        includeTextLabels: false,
        svgWidth: 720,
        svgHeight: 320,
      }),
    ).toMatchSvgSnapshot(import.meta.path)
  },
)
