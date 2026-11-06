// Chromium treats fulfilled HTTP documents as requiring Local Network Access.
// The caller supplies its already validated app base (Stage3 uses port3173).
// This grants only browser reachability; all transport/write fences still apply.
export async function grantAppLocalNetwork(context, base) {
  const url = new URL(base);
  if (
    url.origin !== base ||
    url.protocol !== "http:" ||
    !["localhost", "127.0.0.1"].includes(url.hostname) ||
    !url.port
  )
    throw Error(
      "Local network permission requires the exact loopback app origin",
    );
  await context.grantPermissions(["local-network-access"], { origin: base });
}
