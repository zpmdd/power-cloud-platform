import type { ReactNode } from "react";

import type { BusinessEntry } from "./business";
import { pageFor } from "./navigation";

// 原模块直接访问时有独立页签，工作页复用其内容时仍由工作页路由提供标题。
export function moduleMetadata(section: BusinessEntry["section"]) {
  return { title: pageFor(`/dashboard/${section}`)?.title };
}

export function ModuleLayout({ children }: { children: ReactNode }) {
  return children;
}
