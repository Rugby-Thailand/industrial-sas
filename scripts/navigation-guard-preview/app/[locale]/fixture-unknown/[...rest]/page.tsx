import { notFound } from "next/navigation";

// Any address below this fixture is unknown, like the app's catch-all.
export default function UnknownAddress(): never {
  notFound();
}
