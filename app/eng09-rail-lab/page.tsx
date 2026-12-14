import { notFound } from "next/navigation";
import { RailLab } from "./RailLab";

export const dynamic = "force-dynamic";

export default function RailLabPage() {
  if (process.env.NODE_ENV !== "development") {
    notFound();
  }

  return <RailLab />;
}
