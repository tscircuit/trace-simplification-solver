import { expect, test } from "bun:test"
import { getTracePadGap } from "../fixtures/getTracePadGap"
import { ConnectivityMap } from "circuit-json-to-connectivity-map"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { MultiSimplifiedPathSolver, type Obstacle } from "../../index"
import { pads, routes } from "../fixtures/srj15-sample26.json"

// Top-layer ends of the two affected traces and five neighbors in
// dataset-srj15/sample26-region-reroute.srj.json, anchored at the last drills.
const [neighbor, signal, ...fixed] = routes
const obstacles: Obstacle[] = pads.map((pad) => ({
  ...pad,
  type: "rect",
  layers: ["top"],
}))
const [pad17, pad18, pad19, , pad21] = obstacles
const run = (extra: Obstacle[] = []): MultiSimplifiedPathSolver => {
  const solver = new MultiSimplifiedPathSolver({
    unsimplifiedHdRoutes: [neighbor, signal],
    otherHdRoutes: fixed,
    obstacles: [...obstacles, ...extra],
    connMap: new ConnectivityMap({
      source_net_42: [neighbor.connectionName, "pcb_smtpad_20"],
      source_net_0: [signal.connectionName, "pcb_smtpad_42"],
    }),
    defaultViaDiameter: 0.3,
    useTraceWidthAwareClearance: true,
    enableVertexShortcuts: true,
  })
  solver.solve()
  return solver
}

test("SRJ15 sample 26 measures top copper clearance at pad 17", async (): Promise<void> => {
  const solver = run()
  expect(solver.solved).toBeTrue()
  const [peer, result] = solver.simplifiedHdRoutes
  const measured = getTracePadGap(result, pad17)
  expect(getTracePadGap(signal, pad17)).toBeCloseTo(-0.012857, 6)
  expect(getTracePadGap(peer, pad18)).toBeGreaterThanOrEqual(0.1)
  expect(getTracePadGap(peer, pad19)).toBeGreaterThanOrEqual(0.1)
  expect(measured).toBeGreaterThanOrEqual(0.1)
  expect(getTracePadGap(result, pad18)).toBeGreaterThanOrEqual(0.1)
  expect(getTracePadGap(peer, pad21)).toBeGreaterThanOrEqual(0.1)
  expect(result.route[0]).toMatchObject(signal.route[0])
  expect(result.route.at(-1)!).toMatchObject(signal.route.at(-1)!)
  expect(peer.route[0]).toMatchObject(neighbor.route[0])
  expect(peer.route.at(-1)!).toMatchObject(neighbor.route.at(-1)!)
  expect(peer.vias).toEqual(neighbor.vias)
  const copper = [result, peer, ...fixed]
  const svg = getSvgFromGraphicsObject(
    {
      coordinateSystem: "cartesian",
      rects: obstacles.map((pad, i) => ({
        center: pad.center,
        width: pad.width,
        height: pad.height,
        fill: i === 0 ? "#194d70" : "#d5dee6",
      })),
      lines: copper.map((r, i) => ({
        points: r.route,
        strokeWidth: r.traceThickness,
        strokeColor: ["#007a69", "#be4a23"][i] ?? "#8999ad",
      })),
      circles: copper.flatMap((r) =>
        r.vias.map((center) => ({
          center,
          radius: r.viaDiameter / 2,
          fill: "#3d4652",
        })),
      ),
      texts: [
        ...[pad18, pad19].map((pad, i) => ({
          ...pad.center,
          text: String(i + 18),
          fontSize: 0.15,
          color: "#194d70",
        })),
        {
          x: pad17.center.x,
          y: pad17.center.y,
          text: "17",
          fontSize: 0.17,
          color: "white",
        },
        {
          x: -9.6,
          y: 5.84,
          text: `Pad 17 gap   ${measured.toFixed(6)} mm     /     Minimum   0.100 mm`,
          fontSize: 0.19,
        },
      ],
    },
    {
      svgWidth: 900,
      svgHeight: 750,
      backgroundColor: "white",
      hideInlineLabels: true,
      includeTextLabels: false,
    },
  )
  await expect(svg).toMatchSvgSnapshot(import.meta.path)
})

test("a blocked second path leaves the first trace in place", (): void => {
  const end = signal.route.at(-1)!
  const solver = run([
    {
      type: "rect",
      center: { x: end.x + 0.15, y: end.y },
      width: 0.1,
      height: 0.1,
      layers: ["top"],
      connectedTo: ["blocker"],
    },
  ])
  expect(solver.solved).toBeTrue()
  const [peer, result] = solver.simplifiedHdRoutes
  expect(getTracePadGap(peer, pad18)).toBeCloseTo(
    getTracePadGap(neighbor, pad18),
    6,
  )
  expect(getTracePadGap(result, pad17)).toBeCloseTo(
    getTracePadGap(signal, pad17),
    6,
  )
})
