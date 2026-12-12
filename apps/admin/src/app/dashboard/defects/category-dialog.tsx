import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { type Category, queryFor } from "./defects";
import { Choice } from "./fields";

export function CategoryDialog({
  types,
  close,
  select,
}: {
  types: { id: string; name: string }[];
  close: () => void;
  select: (category: Category) => void;
}) {
  const { role, station } = useStation();
  const [deviceType, setType] = useState("");
  const [keyword, setKeyword] = useState("");
  const result = useResource<Category[]>(
    role,
    stationPath(station.id, `defects/categories${queryFor({ deviceType, keyword })}`),
  );

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>缺陷类别查询</DialogTitle>
          <DialogDescription>{station.name} · 类别和消缺时限仅供虚构演示。</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2 sm:grid-cols-[10rem_1fr]">
          <Choice label="设备类型" options={types} value={deviceType} onChange={setType} />
          <Input
            type="search"
            aria-label="搜索类别名称"
            placeholder="搜索类别名称"
            maxLength={1000}
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
          />
        </div>
        {!result.data && <Pending {...result} />}
        {result.data?.length === 0 && <Empty>没有符合条件的类别。</Empty>}
        {result.data && result.data.length > 0 && (
          <div className="min-w-0 overflow-x-auto rounded-lg border">
            <table className="data-table **:is-[td,th]:px-2">
              <thead>
                <tr>
                  <th>设备类型</th>
                  <th>缺陷类别</th>
                  <th>消缺时限</th>
                  <th className="text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                {result.data.map((category) => (
                  <tr key={category.id}>
                    <td>{category.deviceType}</td>
                    <td>{category.name}</td>
                    <td>{category.limitHours} 小时</td>
                    <td className="text-right">
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`查看${category.deviceType}${category.name}记录`}
                        className="text-(--series-primary)"
                        onClick={() => select(category)}
                      >
                        查看记录
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
