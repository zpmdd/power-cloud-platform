// 弹窗已卸载、入口仍可用且用户没转到别处时，才把焦点交还原按钮。
export function restoreButtonFocus(button: HTMLButtonElement | null, event?: Event) {
  if (!button?.isConnected) return;
  const doc = button.ownerDocument;
  if (
    doc.activeElement !== doc.body ||
    button.closest("[hidden], [inert], [aria-hidden=true], [aria-disabled=true], :disabled")
  )
    return;
  event?.preventDefault();
  button.focus({ preventScroll: true });
}
