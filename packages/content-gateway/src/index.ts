export {
  buildServer,
  composeInstructions,
  recordIsUndescribed,
  type Registration,
} from "./server.js";
export { compose, composeFrom, type Composition, type CompositionInput } from "./compose.js";
export { main, GATEWAY_VERSION } from "./main.js";
export { createDoor, type Door, type DoorMcpHandler, type DoorOptions } from "./http.js";
export { runHttp } from "./node-host.js";
export {
  defineWorker,
  WorkerConfigError,
  type WorkerHost,
  type WorkerOptions,
} from "./worker-host.js";
export { GATEWAY_FILE, GatewayConfigError, gatewayPathFor, loadGateway } from "./gateway-load.js";
export {
  assertSurfaceGoverned,
  listServedTools,
  noticeSurface,
  verifyGatewaySurface,
  type VerifyOptions,
} from "./gateway-verify.js";
export { default as buildDefaultGateway } from "./default-gateway.js";
export * from "./gateway-api.js";
