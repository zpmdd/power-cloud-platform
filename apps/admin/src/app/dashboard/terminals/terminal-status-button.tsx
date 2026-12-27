import { Ban } from "lucide-react";

import { Button } from "@/components/ui/button";

import type { TerminalRow } from "./terminal";

type Source = { one: TerminalRow | undefined } | { row: TerminalRow };

export function TerminalStatusButton(props: Source & { blocked: boolean; review: (row: TerminalRow) => void }) {
  const inline = "row" in props;
  const row = inline ? props.row : props.one;
  const enable = inline && props.row.status === "disabled";
  const allowed = enable ? !props.row.codeConflict : row?.status === "enabled";
  const target = !props.blocked && allowed ? row : undefined;
  const action = enable ? "启用" : "停用";
  return (
    <Button
      type="button"
      size="sm"
      variant={inline ? "outline" : "destructive"}
      disabled={!target}
      aria-haspopup="dialog"
      aria-label={inline ? `${props.row.code} ${action}` : "停用所选终端"}
      title={target && `${action} ${target.name} · ${target.code}`}
      onClick={target && (() => props.review(target))}
    >
      {!inline && <Ban />}
      {inline ? action : "停用所选"}
    </Button>
  );
}
