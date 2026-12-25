import type { PcbCopperPour } from "circuit-json"
import { getSvgFromGraphicsObject, type GraphicsObject } from "graphics-debug"
import { getCopperColor } from "../../../lib/utils/getCopperColor"
import { safeTransparentize } from "../../../lib/solvers/colors"
import source from "./source.json"

const layerNames = ["Top", "Inner 1", "Inner 2", "Bottom"]

export function getT113BoardView(
  graphics: GraphicsObject,
  { pour, z }: { pour: PcbCopperPour; z?: number },
): string {
  const view: GraphicsObject = {
    ...graphics,
    lines: graphics.lines?.filter(
      (line) => z === undefined || line.layer === `z${z}`,
    ),
    rects: graphics.rects?.filter(
      (rect) =>
        z === undefined || rect.layer?.slice(1).split(",").includes(String(z)),
    ),
    // The T113 uses through vias only. Each drill is visible on all four layers.
    circles: graphics.circles?.flatMap((via) => [
      { ...via, fill: "#17263b", stroke: "none" },
      {
        center: via.center,
        radius: source.viaHoleDiameter / 2,
        fill: "white",
        stroke: "none",
      },
    ]),
    texts:
      z === undefined
        ? [...(graphics.texts ?? [])]
        : [
            {
              x: -60,
              y: 40,
              fontSize: 2.6,
              anchorSide: "center_left",
              text: `T113-S3    /    ${layerNames[z]}`,
              color: getCopperColor(z, 4),
            },
            {
              x: 60,
              y: 40,
              fontSize: 2,
              anchorSide: "center_right",
              text: "120 × 72 mm    /    viewed from top",
              color: "#475569",
            },
          ],
  }
  if (pour.shape !== "brep" || pour.layer !== "inner1")
    throw new Error("Expected the T113 Inner 1 ground pour")
  if (z === undefined || z === 1) {
    const { outer_ring, inner_rings } = pour.brep_shape
    // The outer ring and holes have opposite winding. Retrace each bridge
    // so the single graphics-debug polygon leaves every cutout unfilled.
    const anchor = outer_ring.vertices[0]!
    const points = [...outer_ring.vertices, anchor]
    for (const { vertices } of inner_rings) {
      points.push(...vertices, vertices[0]!, anchor)
    }
    view.polygons = [
      {
        points,
        stroke: "none",
        fill: safeTransparentize(
          getCopperColor(1, 4),
          z === undefined ? 0.89 : 0.68,
        ),
      },
    ]
  }
  view.lines?.push({
    points: [
      { x: -60, y: -36 },
      { x: 60, y: -36 },
      { x: 60, y: 36 },
      { x: -60, y: 36 },
      { x: -60, y: -36 },
    ],
    strokeColor: "#8192a8",
    strokeWidth: 0.16,
  })
  for (const [index, name] of layerNames.entries()) {
    const color =
      z === undefined || z === index ? getCopperColor(index, 4) : "#9ca9b9"
    view.texts?.push({
      x: [-55, -38, -20, -2][index]!,
      y: -40,
      fontSize: 2.1,
      text: name,
      color,
    })
  }
  view.circles?.push(
    { center: { x: 10, y: -40 }, radius: 0.8, fill: "#17263b" },
    { center: { x: 10, y: -40 }, radius: 0.36, fill: "white", stroke: "none" },
  )
  view.texts?.push({
    x: 15,
    y: -40,
    fontSize: 2,
    text: "Via",
    color: "#17263b",
  })
  if (view.polygons) {
    view.rects?.push({
      center: { x: 27, y: -40 },
      width: 3,
      height: 2,
      fill: view.polygons[0]!.fill,
      stroke: "none",
    })
    view.texts?.push({
      x: 30,
      y: -40,
      anchorSide: "center_left",
      fontSize: 2,
      text: "Inner 1 GND pour",
      color: getCopperColor(1, 4),
    })
  }
  return getSvgFromGraphicsObject(view, {
    backgroundColor: "white",
    hideInlineLabels: true,
    includeTextLabels: false,
    svgWidth: 1600,
    svgHeight: 1140,
  })
}
