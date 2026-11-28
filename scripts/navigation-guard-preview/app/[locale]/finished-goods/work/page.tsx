import { connection } from "next/server";
import { OpenWorkFixture } from "../../../../openWorkFixture";

export default async function OpenWorkFixturePage() {
  // Rendered per request: row ages are relative to the current clock.
  await connection();
  return <OpenWorkFixture />;
}
