import { CircleAlert, CircleCheck } from "lucide-react";

import type { Asset } from "./assets";

export function RunState({ status }: { status: Asset["status"] }) {
  const warning = status === "warning";
  const Icon = warning ? CircleAlert : CircleCheck;
  return (
    <span
      className={
        warning
          ? "inline-flex items-center gap-1 font-medium text-amber-800 dark:text-amber-300"
          : "inline-flex items-center gap-1 text-(--series-secondary)"
      }
    >
      <Icon className="size-3.5" />
      {warning ? "告警" : "正常"}
    </span>
  );
}
