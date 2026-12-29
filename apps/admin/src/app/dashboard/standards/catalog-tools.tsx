import { type ReactNode, useId } from "react";

import { RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";

import { ViewHint } from "../_components/view-hint";
import { FilterToggle } from "../organization/list-tools";

type Props = {
  count?: number;
  actions?: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  filtered: boolean;
  pending: boolean;
  refresh?: () => void;
  children: ReactNode;
};

export function CatalogRefresh({ label, hint, refresh }: { label: string; hint?: string; refresh?: () => void }) {
  const reason = "请先处理当前打开的配置";
  const button = (
    <Button
      type="button"
      size="icon-sm"
      className="size-[32px] [&_svg]:size-[16px]"
      variant="outline"
      aria-label={label}
      title={refresh ? undefined : reason}
      disabled={!refresh}
      onClick={refresh}
    >
      <RefreshCw aria-hidden />
    </Button>
  );
  if (!refresh) return button;
  return <ViewHint text={hint ?? label}>{button}</ViewHint>;
}

export function CatalogTools({ count, actions, open, onOpenChange, filtered, pending, refresh, children }: Props) {
  const id = useId();
  return (
    <>
      <div className="flex min-h-14 flex-wrap items-center gap-1.5 px-3 py-3">
        <h2 className="panel-title">巡检标准{count !== undefined && ` · ${count}`}</h2>
        {actions}
        <div className="ml-auto flex items-center gap-1.5">
          <FilterToggle label="巡检标准" controls={id} open={open} onOpenChange={onOpenChange} />
          <CatalogRefresh label="刷新巡检标准" hint="刷新标准目录及所选标准的巡检项目" refresh={refresh} />
        </div>
        {!open && (filtered || pending) && (
          <div className="flex basis-full flex-wrap gap-2 text-xs text-(--series-primary)" role="status">
            {filtered && <span>已筛选</span>}
            {pending && <span>关键字待查询</span>}
          </div>
        )}
      </div>
      <div id={id} hidden={!open}>
        {children}
      </div>
    </>
  );
}
