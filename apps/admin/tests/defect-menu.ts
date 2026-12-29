import { createElement, type ReactElement } from "react";

import { DropdownMenu } from "radix-ui";
import { renderToStaticMarkup } from "react-dom/server";

// 静态渲染不挂载 Portal，单独在真实菜单上下文中核对行命令。
export function renderCommands(children: ReactElement) {
  return renderToStaticMarkup(
    createElement(DropdownMenu.Root, { open: true }, createElement(DropdownMenu.Content, null, children)),
  );
}
