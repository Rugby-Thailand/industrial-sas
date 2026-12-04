import net from "node:net";
import { once } from "node:events";
import { setTimeout } from "node:timers/promises";

const loopback = ["127.0.0.1", "::1"];

async function accepts(port, host) {
  const socket = net.connect({ port, host });
  socket.setTimeout(1_000);
  try {
    return await Promise.race([
      once(socket, "connect").then(() => true),
      once(socket, "timeout").then(() => false),
    ]);
  } catch {
    return false;
  } finally {
    socket.destroy();
  }
}

/** Probe listeners as well as binds: macOS permits some overlapping binds. */
export async function isLoopbackPortFree(port) {
  for (const host of loopback) if (await accepts(port, host)) return false;
  for (const host of [...loopback, "0.0.0.0", "::"]) {
    const server = net.createServer();
    try {
      server.listen({ port, host });
      await once(server, "listening");
    } catch (error) {
      if (error.code === "EADDRINUSE" || error.code === "EACCES") return false;
      if (error.code !== "EAFNOSUPPORT" && error.code !== "EADDRNOTAVAIL")
        throw error;
    } finally {
      if (server.listening)
        await new Promise((resolve) => server.close(resolve));
    }
  }
  return true;
}

export async function findLoopbackPort(excluded) {
  // Stay below the typical ephemeral range so clients are less likely to claim
  // an assigned port between setup and startup.
  for (let port = 18000; port < 20000; port++) {
    if (!excluded.has(port) && (await isLoopbackPortFree(port))) return port;
  }
  throw new Error("No free worktree port in the range 18000–19999");
}

export async function requireWorktreePortFree(port) {
  if (!(await isLoopbackPortFree(port))) {
    throw new Error(
      `Worktree port ${port} is in use. Stop its owner before retrying.`,
    );
  }
}

export async function waitForHttp(url, accepts, signal) {
  while (!signal.aborted) {
    let response;
    try {
      response = await fetch(url, {
        redirect: "manual",
        signal: AbortSignal.any([signal, AbortSignal.timeout(1_000)]),
      });
    } catch {
      // A child can take a moment to start listening.
    }
    if (response) {
      try {
        if (await accepts(response)) return;
      } finally {
        await response.body?.cancel().catch(() => {});
      }
    }
    await setTimeout(150, undefined, { signal });
  }
  signal.throwIfAborted();
}
