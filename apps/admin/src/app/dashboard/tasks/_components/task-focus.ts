// 原控件禁用或移除后，浏览器可能退回正文，嵌套窗也可能把焦点收回到外窗本身。
export function resumeTaskFocus(target: HTMLElement | null) {
  if (!target?.isConnected || target.closest("[hidden], [inert], [aria-hidden=true], [aria-disabled=true], :disabled"))
    return;
  const { activeElement, body } = target.ownerDocument;
  if (activeElement === body || (activeElement && activeElement === target.closest('[role="dialog"]'))) {
    target.focus();
  }
}

// 草稿入口消失后只找同单的编辑入口，避免误回“查看”或其他任务。
export function resumeTaskEntry(list: HTMLElement | null, id: string) {
  if (!list) return;
  const entries = list.querySelectorAll<HTMLButtonElement>("button[data-edit-task]:enabled");
  const row = Array.from(entries).find((button) => button.dataset.editTask === id);
  resumeTaskFocus(row ?? list.querySelector("h2"));
}
