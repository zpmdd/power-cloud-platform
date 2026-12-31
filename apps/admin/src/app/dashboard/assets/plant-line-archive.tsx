import { useState } from "react";

import { Archive, ArrowLeft } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { roles, timestamp } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { LineProfile } from "./plant-line-details";
import { type LineRecord, type LineRevision, lineHistoryPath, validLineArchive, validLineHistory } from "./plant-lines";
import { type PlantNode, targetKey } from "./plant-nodes";

const kinds = { collector: "集电线路", outgoing: "送出线路" };

export function LineVersions({ stationName, rows }: { stationName: string; rows: LineRevision[] }) {
  const [version, setVersion] = useState(rows[0]?.version);
  const row = rows.find((item) => item.version === version) ?? rows[0];
  if (!row) return <Empty>未读到该线路的登记历史，请返回清单核对。</Empty>;
  return (
    <div className="min-w-0 space-y-4">
      <p className="font-medium wrap-anywhere whitespace-pre-wrap">
        {stationName} · {kinds[row.kind]} · 原线路名「{row.lineName}」
      </p>
      <label className="flex min-w-0 flex-wrap items-center gap-2">
        登记版本
        <select
          className="bg-background h-9 max-w-full min-w-0 rounded-md border px-2"
          value={row.version}
          onChange={(event) => setVersion(Number(event.currentTarget.value))}
        >
          {rows.map((item) => (
            <option key={item.version} value={item.version}>
              V{item.version} · {timestamp(item.at)} · {roles[item.role].name}
            </option>
          ))}
        </select>
      </label>
      <LineProfile key={row.version} stationName={stationName} row={row} />
    </div>
  );
}

function LineHistory({ line }: { line: LineRecord }) {
  const { station, role } = useStation();
  const path = line.stationId === station.id ? lineHistoryPath(line) : null;
  const history = useResource<LineRevision[]>(role, path, String(line.version));
  if (!path) return <Empty>请选择本站线路。</Empty>;
  if (history.data === undefined) return <Pending {...history} />;
  if (!validLineHistory(history.data, line))
    return <Pending error="历版资料与当前线路或版本不符，请关闭并刷新清单。" reload={history.reload} />;
  return <LineVersions stationName={station.name} rows={history.data} />;
}

export function LineArchiveRows({ stationName, rows }: { stationName: string; rows: LineRevision[] }) {
  const [key, setKey] = useState("");
  const line = rows.find((row) => targetKey(row) === key);
  if (line)
    return (
      <>
        <Button type="button" variant="outline" size="sm" className="justify-self-start" onClick={() => setKey("")}>
          <ArrowLeft /> 返回无成员清单
        </Button>
        <LineHistory line={line} />
      </>
    );
  return (
    <div className="min-w-0 space-y-2">
      <p className="font-medium wrap-anywhere">
        {stationName} · {rows.length} 条
      </p>
      {!rows.length && <Empty>本站暂无已登记且当前无成员的线路档案。</Empty>}
      {rows.map((row) => (
        <div key={targetKey(row)} className="flex flex-wrap items-center gap-2 border-t py-3">
          <div className="min-w-0 flex-1 space-y-1 wrap-anywhere whitespace-pre-wrap">
            <p>
              {kinds[row.kind]} · 原线路名「{row.lineName}」
            </p>
            <p>设备名称 · {row.profile.name}</p>
            <p className="text-muted-foreground text-xs">
              最新登记 V{row.version} · {timestamp(row.at)} · {roles[row.role].name}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={`查看${kinds[row.kind]} ${row.lineName} 的历版档案`}
            onClick={() => setKey(targetKey(row))}
          >
            查看历版
          </Button>
        </div>
      ))}
    </div>
  );
}

function MemberlessLines({ nodes }: { nodes: PlantNode[] }) {
  const { station, role } = useStation();
  const list = useResource<LineRevision[]>(role, stationPath(station.id, "assets/plant-lines?view=withoutMembers"));
  if (list.data === undefined) return <Pending {...list} />;
  if (!validLineArchive(list.data, station.id, nodes))
    return <Pending error="无成员线路档案与本站目录不符，请关闭并刷新目录。" reload={list.reload} />;
  return <LineArchiveRows stationName={station.name} rows={list.data} />;
}

export function LineArchive(props: { line: LineRecord } | { nodes: PlantNode[]; blocked?: string }) {
  const history = "line" in props;
  if (history && !props.line.profile) return null;
  return (
    <Dialog>
      <DialogTrigger asChild>
        {history ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label={`查看${kinds[props.line.kind]} ${props.line.lineName} 的历版档案`}
          >
            历版
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            className="w-full peer-data-[collapsed=true]:hidden"
            disabled={!!props.blocked}
            title={props.blocked}
          >
            <Archive /> 无成员线路档案
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] grid-cols-1 overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{history ? "线路档案历版" : "无成员线路档案"}</DialogTitle>
          <DialogDescription>集电线路共用档案，登记时间仅对应档案版本。</DialogDescription>
        </DialogHeader>
        {history ? <LineHistory line={props.line} /> : <MemberlessLines nodes={props.nodes} />}
      </DialogContent>
    </Dialog>
  );
}
