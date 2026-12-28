import type { Metadata } from "next";
import Screen from "@/features/Simulator";

export const metadata: Metadata = { title: "AI Call Simulator" };

export default function Page() {
  return <Screen />;
}
