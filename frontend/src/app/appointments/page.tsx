import type { Metadata } from "next";
import Screen from "@/features/Appointments";

export const metadata: Metadata = { title: "Appointments" };

export default function Page() {
  return <Screen />;
}
