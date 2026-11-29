import type { ConnectivityMap } from "circuit-json-to-connectivity-map"
import type { ObstacleSpatialHashIndex } from "../../data-structures/ObstacleTree"
import type { HighDensityRoute } from "../../types/high-density-types"

export const canEndpointConnectOnLayer = ({
  endpointX,
  endpointY,
  targetZ,
  endpointPcbPortId,
  terminalLayerIndicesByPcbPortId,
  obstacleSHI,
  route,
  connMap,
}: {
  endpointX: number
  endpointY: number
  targetZ: number
  endpointPcbPortId?: string
  terminalLayerIndicesByPcbPortId?: ReadonlyMap<string, ReadonlySet<number>>
  obstacleSHI: ObstacleSpatialHashIndex
  route: HighDensityRoute
  connMap: ConnectivityMap
}): boolean => {
  // Same-net obstacle connectivity may belong to a different coincident PCB
  // port, so port-specific terminal-layer metadata is the stricter guard.
  const endpointTerminalLayerIndices = endpointPcbPortId
    ? terminalLayerIndicesByPcbPortId?.get(endpointPcbPortId)
    : undefined
  if (
    endpointTerminalLayerIndices &&
    !endpointTerminalLayerIndices.has(targetZ)
  ) {
    return false
  }

  const routeIds = [route.connectionName, route.rootConnectionName].filter(
    (id): id is string => id !== undefined,
  )
  const nearbyObstacles = obstacleSHI.searchArea(endpointX, endpointY, 4, 4)
  const connectedObstacles = nearbyObstacles.filter((obstacle) => {
    if (obstacle.isCopperPour || obstacle.isFanoutSourceKeepout) return false
    const obstacleIsConnectedToRoute = routeIds.some((routeId) =>
      obstacle.connectedTo.some(
        (connectedId) =>
          connectedId === routeId ||
          connMap.areIdsConnected(routeId, connectedId),
      ),
    )
    if (!obstacleIsConnectedToRoute) {
      return false
    }
    const dx = endpointX - obstacle.center.x
    const dy = endpointY - obstacle.center.y
    if (obstacle.shape === "circle") {
      return Math.hypot(dx, dy) <= obstacle.width / 2 + 0.05
    }
    const radians = ((obstacle.ccwRotationDegrees ?? 0) * Math.PI) / 180
    const cos = Math.cos(radians)
    const sin = Math.sin(radians)
    const localX = dx * cos + dy * sin
    const localY = -dx * sin + dy * cos
    return (
      Math.abs(localX) <= obstacle.width / 2 + 0.05 &&
      Math.abs(localY) <= obstacle.height / 2 + 0.05
    )
  })

  if (connectedObstacles.length > 0) {
    return connectedObstacles.some((obstacle) =>
      obstacle.__zLayers?.includes(targetZ),
    )
  }

  return false
}
