export default async function RepeatedFailureFixture({
  searchParams,
}: {
  readonly searchParams: Promise<{ query?: string }>;
}) {
  await searchParams;
  throw new Error("Synthetic route failure has a private value");
}
