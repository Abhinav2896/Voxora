import type { Metadata } from "next";
import Screen from "@/features/Schedule";

export const metadata: Metadata = { title: "Technician Schedule" };

export default function Page() {
  return <Screen />;
}
