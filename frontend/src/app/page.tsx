import type { Metadata } from "next";
import Screen from "@/features/Overview";

export const metadata: Metadata = { title: "Operations Overview" };

export default function Page() {
  return <Screen />;
}
