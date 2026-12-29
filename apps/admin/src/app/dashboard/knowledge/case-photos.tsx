import { Images } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";

import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { DefectPhotos } from "../defects/defect-photos";
import { type Detail, detailPath } from "../defects/defects";
import type { KnowledgeCase } from "./case-info";
import { finalSubmission, hasOriginal } from "./case-source";

type Props = {
  row: KnowledgeCase;
  open: boolean;
  toggle: () => void;
  verified: boolean;
  recheck: () => void;
};

function Original({ row, recheck }: Pick<Props, "row" | "recheck">) {
  const { station, role } = useStation();
  const order = useResource<Detail>(role, detailPath(station.id, row.id));
  if (!order.data) return <Pending error={order.error} reload={recheck} />;
  const submit = finalSubmission(row, order.data);
  if (!submit) return <p role="alert">无法确认与归档版本相符的提交，请核对原工单。</p>;
  if (submit.photos === undefined || (Array.isArray(submit.photos) && !submit.photos.length))
    return <p role="status">原工单未返回本次提交的附图。</p>;

  return (
    <div className="space-y-2">
      <p className="text-muted-foreground">
        提交 V{submit.version} · 归档 V{order.data.version}
      </p>
      <DefectPhotos defectId={order.data.id} photos={submit.photos} origin={`提交 V${submit.version}`} inline />
    </div>
  );
}

export function CasePhotos({ row, open, toggle, verified, recheck }: Props) {
  if (!hasOriginal(row)) return <p className="text-muted-foreground text-xs">缺少归档版本，无法核对原单附图。</p>;
  return (
    <section className="min-w-0 space-y-3 border-t pt-3 text-[length:var(--work-body)]" aria-label="原工单附图">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="outline" onClick={toggle} aria-expanded={open}>
          <Images />
          {open ? "收起原单附图" : "查看原单附图"}
        </Button>
        {open && <span className="text-muted-foreground">归档前最后一次提交</span>}
      </div>
      {open && (verified ? <Original row={row} recheck={recheck} /> : <p role="status">正在核对案例版本…</p>)}
    </section>
  );
}
