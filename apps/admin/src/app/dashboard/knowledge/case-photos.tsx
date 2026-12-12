import { useState } from "react";

import { Images } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";

import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { DefectPhotos } from "../defects/defect-photos";
import { type Detail, detailPath } from "../defects/defects";
import type { KnowledgeCase } from "./case-info";
import { finalSubmission, hasOriginal, samePublication } from "./case-source";

type Props = { row: KnowledgeCase; path: string; manage: boolean };

function Original({ row, path, manage }: Props) {
  const { station, role } = useStation();
  const current = useResource<KnowledgeCase>(role, path);
  const valid = current.data && samePublication(row, current.data, station.id, manage);
  const order = useResource<Detail>(role, valid ? detailPath(station.id, row.id) : null);
  if (!current.data) return <Pending {...current} />;
  if (!valid) return <p role="alert">案例已变更，请关闭详情并重新查询。</p>;
  if (!order.data) return <Pending error={order.error} reload={current.reload} />;
  const submit = finalSubmission(row, order.data);
  if (!submit) return <p role="alert">无法确认与归档版本相符的提交，请核对原工单。</p>;
  if (submit.photos === undefined || (Array.isArray(submit.photos) && !submit.photos.length))
    return <p role="status">原工单未返回本次提交的附图。</p>;

  return (
    <div className="space-y-2">
      <p className="text-muted-foreground">
        提交 V{submit.version} · 归档 V{order.data.version}
      </p>
      <DefectPhotos defectId={order.data.id} photos={submit.photos} inline />
    </div>
  );
}

export function CasePhotos(props: Props) {
  const [open, setOpen] = useState(false);
  if (!hasOriginal(props.row)) return <p className="text-muted-foreground text-xs">缺少归档版本，无法核对原单附图。</p>;
  return (
    <section className="min-w-0 space-y-2 border-t pt-3 text-xs" aria-label="原工单附图">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="outline" onClick={() => setOpen(!open)} aria-expanded={open}>
          <Images />
          {open ? "收起原单附图" : "查看原单附图"}
        </Button>
        <span className="text-muted-foreground">按原工单权限查看归档前最后一次提交的图片。</span>
      </div>
      {open && <Original {...props} />}
    </section>
  );
}
