import { Ban } from "lucide-react";

import { Button } from "@/components/ui/button";

import { RowAction } from "../assets/row-actions";
import type { TerminalRow } from "./terminal";

type Source = { one: TerminalRow | undefined } | { row: TerminalRow };

export function TerminalStatusButton(
  props: Source & { blocked: boolean; review: (row: TerminalRow, trigger: HTMLButtonElement) => void },
) {
  const inline = "row" in props;
  const row = inline ? props.row : props.one;
  const enable = inline && props.row.status === "disabled";
  const allowed = enable ? !props.row.codeConflict : row?.status === "enabled";
  const target = !props.blocked && allowed ? row : undefined;
  const action = enable ? "启用" : "停用";
  const unavailable = enable && props.row.codeConflict ? "请先维护重复编号" : "请先完成当前操作";
  if (inline)
    return (
      <RowAction
        dialog
        label={`${props.row.code} ${action}`}
        title={target ? `${action} ${target.name} · ${target.code}` : unavailable}
        disabled={!target}
        choose={(trigger) => target && props.review(target, trigger)}
      >
        {action}
      </RowAction>
    );
  return (
    <Button
      type="button"
      size="sm"
      variant="destructive"
      disabled={!target}
      aria-haspopup="dialog"
      aria-label="停用所选终端"
      title={target && `${action} ${target.name} · ${target.code}`}
      onClick={target && ((event) => props.review(target, event.currentTarget))}
    >
      <Ban />
      停用所选
    </Button>
  );
}
