import { expect, test } from "bun:test"
import { MultiSimplifiedPathSolver, type HighDensityRoute } from "../../index"

test("finish a repaired bend without moving a junction or cutting through later copper", () => {
  const signal: HighDensityRoute = {
    connectionName: "signal",
    traceThickness: 0.15,
    viaDiameter: 0.4,
    vias: [],
    route: [
      { x: 0, y: 0, z: 0, pcb_port_id: "a" },
      { x: 0, y: 2, z: 0, traceThickness: 0.15 },
      { x: 2, y: 2, z: 0, pcb_port_id: "b" },
    ],
  }
  const original = structuredClone(signal)
  const finish = (otherHdRoutes: HighDensityRoute[]): HighDensityRoute =>
    new MultiSimplifiedPathSolver({
      unsimplifiedHdRoutes: [signal],
      otherHdRoutes,
      obstacles: [],
    }).chamferCorners()[0]
  const [start, corner, end] = signal.route
  expect(finish([]).route).toEqual([
    start,
    { x: 0, y: 1, z: 0 },
    { x: 1, y: 2, z: 0 },
    end,
  ])
  const branch = { ...signal, route: [corner, { x: -1, y: 2, z: 0 }] }
  expect(finish([branch])).toEqual(original)
  const crossing = {
    ...signal,
    connectionName: "neighbor",
    route: [
      { x: 0.26, y: 1.74, z: 0 },
      { x: 1, y: 1, z: 0 },
    ],
  }
  expect(finish([crossing])).toEqual(original)
  expect(signal).toEqual(original)
})
