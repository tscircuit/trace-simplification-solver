import { type LayerName, mapZToLayerName } from "./mapZToLayerName"

const copperColors = {
  top: "red",
  inner1: "#007c65",
  inner2: "#ae6500",
  inner3: "#843ac2",
  inner4: "#098ba6",
  inner5: "#b43682",
  inner6: "#597b13",
  inner7: "#684c39",
  inner8: "#5350ad",
  bottom: "blue",
} satisfies Record<LayerName, string>

export function getCopperColor(z: number, layerCount: number): string {
  return (
    copperColors[mapZToLayerName(z, layerCount)] ??
    `hsl(${(z * 137) % 360}, 70%, 45%)`
  )
}
