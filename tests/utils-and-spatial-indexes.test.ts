import { expect, test } from "bun:test"
import { RbushIndex } from "lib/data-structures/RbushIndex"
import { SegmentTree } from "lib/data-structures/SegmentTree"
import { getJumperGraphics } from "lib/utils/getJumperGraphics"
import { mapZToLayerName } from "lib/utils/mapZToLayerName"

test("mapZToLayerName rejects non-integer or non-finite z and layerCount", () => {
  expect(() => mapZToLayerName(Number.NaN, 4)).toThrow()
  expect(() => mapZToLayerName(1.5, 4)).toThrow()
  expect(() => mapZToLayerName(0, Number.NaN)).toThrow()
  expect(() => mapZToLayerName(0, 2.5)).toThrow()
  expect(mapZToLayerName(0, 4)).toBe("top")
  expect(mapZToLayerName(1, 4)).toBe("inner1")
  expect(mapZToLayerName(3, 4)).toBe("bottom")
  expect(mapZToLayerName(1, 1)).toBe("inner1")
})

test("RbushIndex normalizes inverted bounds on insert, bulkLoad, and search", () => {
  const index = new RbushIndex<string>()
  index.insert("a", 5, 5, 1, 1)
  expect(index.search(2, 2, 4, 4)).toEqual(["a"])
  expect(index.search(4, 4, 2, 2)).toEqual(["a"])

  const bulkIndex = new RbushIndex<string>()
  bulkIndex.bulkLoad([{ item: "b", minX: 10, minY: 10, maxX: 6, maxY: 6 }])
  expect(bulkIndex.search(9, 9, 7, 7)).toEqual(["b"])
})

test("SegmentTree clamps negative or non-finite segmentMargin instead of missing intersections", () => {
  const segment: [
    { x: number; y: number; z: number },
    { x: number; y: number; z: number },
  ] = [
    { x: 0, y: 0, z: 0 },
    { x: 1, y: 0, z: 0 },
  ]
  const negativeMarginTree = new SegmentTree([segment], -1)
  expect(
    negativeMarginTree.getSegmentsThatCouldIntersect(
      { x: 0.5, y: -0.1, z: 0 },
      { x: 0.5, y: 0.1, z: 0 },
    ),
  ).toHaveLength(1)

  const nanMarginTree = new SegmentTree([segment], Number.NaN)
  expect(
    nanMarginTree.getSegmentsThatCouldIntersect(
      { x: 0.5, y: -0.1, z: 0 },
      { x: 0.5, y: 0.1, z: 0 },
    ),
  ).toHaveLength(1)
})

test("getJumperGraphics falls back to 0603 dimensions for prototype-key footprints", () => {
  const graphics = getJumperGraphics({
    route_type: "jumper",
    start: { x: 0, y: 0 },
    end: { x: 1, y: 0 },
    footprint: "toString" as any,
  })

  expect(Number.isFinite(graphics.rects[0]!.width)).toBe(true)
  expect(Number.isFinite(graphics.rects[0]!.height)).toBe(true)
  expect(Number.isFinite(graphics.lines[0]!.strokeWidth)).toBe(true)
})
