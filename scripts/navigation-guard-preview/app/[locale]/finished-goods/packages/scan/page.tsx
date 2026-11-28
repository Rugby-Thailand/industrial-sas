import { IntakeScanFixture } from "../../../../../intakeFixture";

export default async function IntakeScanFixturePage({
  searchParams,
}: {
  searchParams: Promise<{ unitId?: string }>;
}) {
  const { unitId } = await searchParams;
  return <IntakeScanFixture unitId={unitId} />;
}
