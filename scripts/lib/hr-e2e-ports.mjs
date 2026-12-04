import { isLoopbackPortFree } from "./loopback-ports.mjs";

export async function requireHrPortFree(port) {
  if (!(await isLoopbackPortFree(port))) {
    throw new Error(
      `HR_E2E_PORT_IN_USE: ${port}; refusing to reuse or stop another service`,
    );
  }
}
