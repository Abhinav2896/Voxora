"use client";

import { Fragment, type ReactNode } from "react";
import { useStore } from "@/store/Workspace";
import Layout from "./Layout";
import Panels from "./Panels";

export default function WorkspaceShell({ children }: { children: ReactNode }) {
  const { ids } = useStore();
  return (
    <Layout>
      <Fragment key={ids.join(",")}>{children}</Fragment>
      <Panels />
    </Layout>
  );
}
