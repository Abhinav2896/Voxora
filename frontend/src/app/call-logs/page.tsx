import type { Metadata } from "next";
import Screen from "@/features/Logs";

export const metadata: Metadata = { title: "Call Logs" };

export default function Page() {
  return <Screen />;
}
