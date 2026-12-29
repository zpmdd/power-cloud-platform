import { useId, useState } from "react";

import { RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";

import { ViewHint } from "../_components/view-hint";
import { FilterToggle } from "../organization/list-tools";

export function useFilterPanel(label: string, applied: boolean, pending: boolean) {
  const controls = useId();
  const [open, setOpen] = useState(true);
  return { label, controls, open, onOpenChange: setOpen, applied, pending };
}

export type FilterPanel = ReturnType<typeof useFilterPanel>;

export function FilterTools({
  panel,
  refreshLabel = "刷新数据",
  refresh,
}: {
  panel?: FilterPanel;
  refreshLabel?: string;
  refresh?: () => void;
}) {
  return (
    <div className="ml-auto flex items-center gap-1.5">
      {panel && !panel.open && (panel.applied || panel.pending) && (
        <span role="status" className="text-xs text-(--series-primary)">
          {panel.applied && "已筛选"}
          {panel.applied && panel.pending && " · "}
          {panel.pending && "有待查条件"}
        </span>
      )}
      {panel && (
        <FilterToggle
          label={panel.label}
          controls={panel.controls}
          open={panel.open}
          onOpenChange={panel.onOpenChange}
        />
      )}
      {refresh && (
        <ViewHint text={refreshLabel}>
          <Button type="button" size="icon-sm" variant="outline" aria-label={refreshLabel} onClick={refresh}>
            <RefreshCw aria-hidden />
          </Button>
        </ViewHint>
      )}
    </div>
  );
}
