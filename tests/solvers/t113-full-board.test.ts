import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { segmentToBoxMinDistance } from "@tscircuit/math-utils"
import { ConnectivityMap } from "circuit-json-to-connectivity-map"
import type { PcbCopperPour } from "circuit-json"
import { getT113BoardView } from "../fixtures/t113-full-board/getT113BoardView"
import {
  TraceSimplificationSolver,
  type TraceSimplificationSolverOptions,
} from "../../index"
import source from "../fixtures/t113-full-board/source.json"

test("T113-S3 full-board via and pad clearance after simplification", async (): Promise<void> => {
  const raw = gunzipSync(
    readFileSync(
      new URL("../fixtures/t113-full-board/input.json.gz", import.meta.url),
    ),
  )
  expect(createHash("sha256").update(raw).digest("hex")).toBe(
    source.inputSha256,
  )
  const captured = JSON.parse(raw.toString())
  const config: TraceSimplificationSolverOptions = {
    ...captured,
    connMap: new ConnectivityMap(captured.connMap),
    netByConnectionName: new Map(captured.netByConnectionName),
  }
  expect(config.hdRoutes).toHaveLength(source.mutableRouteCount)
  expect(config.obstacles).toHaveLength(source.obstacleCount)
  const solver = new TraceSimplificationSolver(config)
  solver.solve()
  expect(solver.solved).toBeTrue()
  const routes = solver.simplifiedHdRoutes
  expect(routes).toHaveLength(config.hdRoutes.length)

  const fanoutName = "fanout:source_trace_198:source-0"
  const via = config.hdRoutes.find((r) => r.connectionName === fanoutName)!
    .vias[0]!
  const fanout = routes.find((r) => r.connectionName === fanoutName)!
  expect(fanout.route.slice(-2)).toMatchObject([
    { ...via, z: 0 },
    { ...via, z: 1 },
  ])
  const retained = fanout.vias.some((v) => v.x === via.x && v.y === via.y)

  const pad = config.obstacles.find(
    (o) => o.circuitJsonMetadata?.pcb_smtpad_id === "pcb_smtpad_249",
  )!
  const trace = routes.find((r) => r.connectionName === "source_trace_147_0")!
  const gap = Math.min(
    ...trace.route.slice(1).map((end, i) => {
      const start = trace.route[i]!
      if (start.z !== 0 || end.z !== 0) return Infinity
      return segmentToBoxMinDistance(start, end, pad) - trace.traceThickness / 2
    }),
  )
  expect(Number.isFinite(gap)).toBeTrue()
  const minimum = config.minTraceToPadEdgeClearance!
  expect(gap).toBeGreaterThanOrEqual(minimum)
  expect(fanout.vias).toContainEqual(via)
  const invalidTransitions = []
  for (const { connectionName, route, vias } of routes) {
    for (let i = 1; i < route.length; i++) {
      const start = route[i - 1]!
      const end = route[i]!
      if (start.z === end.z || start.toNextSegmentType === "through_obstacle")
        continue
      if (
        start.x !== end.x ||
        start.y !== end.y ||
        !vias.some((v) => v.x === start.x && v.y === start.y)
      ) {
        invalidTransitions.push({ connectionName, start, end })
      }
    }
  }

  expect(invalidTransitions).toEqual([])

  const graphics = solver.visualize()
  const outputLines = graphics.lines!.filter((line) => !line.strokeDash)
  const colors = [0, 1, 2, 3].map(
    (z) => outputLines.find((line) => line.layer === `z${z}`)?.strokeColor,
  )
  expect(colors).not.toContain(undefined)
  expect(new Set(colors).size).toBe(4)
  expect(graphics.lines!.every((line) => line.layer)).toBeTrue()

  const pourRaw = gunzipSync(
    readFileSync(
      new URL(
        "../fixtures/t113-full-board/ground-pour.json.gz",
        import.meta.url,
      ),
    ),
  )
  expect(createHash("sha256").update(pourRaw).digest("hex")).toBe(
    source.pourSha256,
  )
  const pour: PcbCopperPour = JSON.parse(pourRaw.toString())
  expect(pour.source_net_id).toBe("source_net_21")
  const viaColor = retained ? "#08775d" : "#bc370c"
  const padColor = gap >= minimum ? "#08775d" : "#bc370c"
  // Keep the full board and both callouts at the same scale.
  for (const [center, dx, dy, strokeColor] of [
    [via, 2, 2, viaColor],
    [pad.center, 2, 2, padColor],
  ] as const) {
    const { x, y } = center
    graphics.lines?.push({
      points: [
        { x: x - dx, y: y - dy },
        { x: x + dx, y: y - dy },
        { x: x + dx, y: y + dy },
        { x: x - dx, y: y + dy },
        { x: x - dx, y: y - dy },
      ],
      strokeColor,
      strokeWidth: 0.25,
    })
  }
  graphics.texts = [
    {
      x: -60,
      y: 40,
      anchorSide: "center_left",
      fontSize: 2.4,
      text: "T113-S3   /   4 layers",
      color: "#172b46",
    },
    {
      x: -5,
      y: 40,
      fontSize: 2.2,
      text: `A    /    via ${retained ? "retained" : "missing"}`,
      color: viaColor,
    },
    {
      x: 60,
      y: 40,
      anchorSide: "center_right",
      fontSize: 2.2,
      text: `B    /    pad gap ${gap.toFixed(3)} mm    /    min ${minimum.toFixed(3)} mm`,
      color: padColor,
    },
    { x: via.x, y: via.y + 4, fontSize: 2.5, text: "A", color: viaColor },
    {
      x: pad.center.x + 4,
      y: pad.center.y,
      fontSize: 2.5,
      text: "B",
      color: padColor,
    },
  ]
  await expect(getT113BoardView(graphics, { pour })).toMatchSvgSnapshot(
    import.meta.path,
    { scale: 1 },
  )
  await expect(getT113BoardView(graphics, { pour, z: 0 })).toMatchSvgSnapshot(
    import.meta.path,
    { svgName: "top", scale: 1 },
  )
  await expect(getT113BoardView(graphics, { pour, z: 1 })).toMatchSvgSnapshot(
    import.meta.path,
    { svgName: "inner1", scale: 1 },
  )
  await expect(getT113BoardView(graphics, { pour, z: 2 })).toMatchSvgSnapshot(
    import.meta.path,
    { svgName: "inner2", scale: 1 },
  )
  await expect(getT113BoardView(graphics, { pour, z: 3 })).toMatchSvgSnapshot(
    import.meta.path,
    { svgName: "bottom", scale: 1 },
  )
}, 120_000)
