// Exact injected read failure only. Source: Convex 1.46 logging.ts
// createHybridErrorStacktrace(Query, path, failure). No broad message regex.
export const SETUP_READ_ERROR_MESSAGE =
  "[CONVEX Q(finishedGoods/workflow:getProduct)] capture: simulated temporary read failure\n  Called by client";
export function isExpectedSetupError(
  shot,
  { name, message, argumentsCount = 1 },
) {
  return (
    shot?.screen?.id === "fg-error" &&
    shot?.fault?.kind === "query-error" &&
    argumentsCount === 1 &&
    name === "Error" &&
    message === SETUP_READ_ERROR_MESSAGE
  );
}
export async function inspectSetupConsoleError(message) {
  const args = message.args();
  if (args.length !== 1) return { argumentsCount: args.length };
  let timer;
  try {
    return await Promise.race([
      args[0].evaluate((value) =>
        value instanceof Error
          ? { argumentsCount: 1, name: value.name, message: value.message }
          : { argumentsCount: 1 },
      ),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve({ argumentsCount: 1 }), 1000);
      }),
    ]);
  } catch {
    return { argumentsCount: 1 };
  } finally {
    clearTimeout(timer);
  }
}
