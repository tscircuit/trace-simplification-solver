import {
  getUniqueValidZLayers,
  getUniqueValidZLayersFromLayerNames,
} from "./mapLayerNameToZ"

type LayerMappedObject = {
  __zLayers?: number[]
  zLayers?: number[]
  layers?: string[]
}

/**
 * Produces a derived object array where every item has a valid `__zLayers` array.
 *
 * This centralizes layer normalization for inputs that may provide `zLayers`
 * or string-based `layers`, so downstream solvers can safely use z-layer logic
 * without requiring pipeline-level SRJ preprocessing.
 */
export const createObjectsWithZLayers = <T extends LayerMappedObject>(
  objects: ReadonlyArray<T>,
  layerCount = 2,
): Array<T & { __zLayers: number[] }> => {
  const allZLayers = Array.from({ length: layerCount }, (_, i) => i)

  return objects.map((object) => {
    const internalZ = object.__zLayers
      ? getUniqueValidZLayers(object.__zLayers, layerCount)
      : []
    const publicZ =
      internalZ.length === 0 && object.zLayers
        ? getUniqueValidZLayers(object.zLayers, layerCount)
        : []
    const namedZ =
      internalZ.length === 0 && publicZ.length === 0 && object.layers
        ? getUniqueValidZLayersFromLayerNames(object.layers, layerCount)
        : []
    const resolvedZ =
      internalZ.length > 0
        ? internalZ
        : publicZ.length > 0
          ? publicZ
          : namedZ.length > 0
            ? namedZ
            : allZLayers

    return { ...object, __zLayers: resolvedZ }
  })
}
