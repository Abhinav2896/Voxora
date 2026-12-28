import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";
import { BRAND } from "@/config/branding";
import WorkspaceProvider from "@/store/Workspace";
import WorkspaceShell from "@/components/WorkspaceShell";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: BRAND.fullName, template: `%s | ${BRAND.fullName}` },
  description: BRAND.description,
  applicationName: BRAND.name,
  icons: { icon: BRAND.logo },
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Suspense fallback={<div className="center-state" role="status">Loading workspace...</div>}>
          <WorkspaceProvider>
            <WorkspaceShell>{children}</WorkspaceShell>
          </WorkspaceProvider>
        </Suspense>
      </body>
    </html>
  );
}
