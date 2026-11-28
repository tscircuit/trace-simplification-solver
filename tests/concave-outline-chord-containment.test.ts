import { expect, test } from "bun:test"
import { doesSegmentCrossPolygonBoundary } from "lib/utils/polygonContainment"

test("rejects exterior chords spanning concave board-outline cutouts", () => {
  const cShapedOutline = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 10, y: 3 },
    { x: 3, y: 3 },
    { x: 3, y: 7 },
    { x: 10, y: 7 },
    { x: 10, y: 10 },
    { x: 0, y: 10 },
  ]

  expect(
    doesSegmentCrossPolygonBoundary({
      start: { x: 8, y: 3 },
      end: { x: 8, y: 7 },
      polygon: cShapedOutline,
      margin: 0.2,
    }),
  ).toBe(true)

  expect(
    doesSegmentCrossPolygonBoundary({
      start: { x: 4, y: 3 },
      end: { x: 9, y: 3 },
      polygon: cShapedOutline,
      margin: 0.2,
    }),
  ).toBe(false)
})
