"use client";

import { useState } from "react";

import { Boxes, ChevronRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";

import { PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { useBusinessView } from "../_components/workspace/business-view";
import styles from "../defects/defect-layout.module.css";
import type { KnowledgeCase } from "./case-info";
import { CaseSearch, type Category, caseOptions } from "./case-search";
import filters from "./filters.module.css";
import { KnowledgeWork } from "./work-page";

export default function Page() {
  const entry = useBusinessView();
  const { role, station, actorId } = useStation();
  return (
    <div className={`${styles.page} ${filters.page}`} key={JSON.stringify([entry, station.id, role, actorId])}>
      {entry === "knowledge" || entry === "shared-cases" ? (
        <KnowledgeWork manage={entry === "shared-cases"} />
      ) : (
        <KnowledgeTabs />
      )}
    </div>
  );
}

function KnowledgeTabs() {
  const { role, station } = useStation();
  const categories = useResource<Category[]>(role, stationPath(station.id, "knowledge/categories/manage"));
  const [view, setView] = useState("library");
  const [deviceType, setDeviceType] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const manage = view === "shares";
  const cases = useResource<KnowledgeCase[]>(
    role,
    categories.data && view !== "categories"
      ? stationPath(station.id, manage ? "knowledge/shares" : "knowledge")
      : null,
  );
  const { types, options } = caseOptions(categories.data ?? [], cases.data ?? [], station.id, manage, deviceType);
  const choices = categories.data?.filter((c) => !deviceType || c.deviceType === deviceType) ?? [];

  function chooseDevice(value: string) {
    setDeviceType(value);
    setCategoryId("");
  }

  function changeView(next: string) {
    // 页签之间只沿用现行目录中的条件，各自的历史候选由本页签重新读取。
    if (deviceType && !choices.length) chooseDevice("");
    else if (categoryId && !choices.some((c) => c.id === categoryId)) setCategoryId("");
    setView(next);
  }

  function findCases(category: Category) {
    setDeviceType(category.deviceType);
    setCategoryId(category.id);
    setView("library");
  }

  return (
    <div className="space-y-5">
      <PageHeading title="缺陷知识与共享" detail={role === "operator" ? null : "只读"} reload={categories.reload} />
      {!categories.data && <Pending {...categories} />}
      {/* 重读目录时保留当前页签与筛选，结果在新目录就绪后重查。 */}
      <Tabs value={view} onValueChange={changeView} className={categories.data ? "gap-4" : "hidden"}>
        <TabsList
          variant="line"
          className="h-auto w-full flex-wrap justify-start gap-2 border-b ps-0 *:data-[slot=tabs-trigger]:flex-none"
        >
          <TabsTrigger value="library">知识中心</TabsTrigger>
          <TabsTrigger value="shares">共享管理</TabsTrigger>
          <TabsTrigger value="categories">故障类别</TabsTrigger>
        </TabsList>
        <div className="grid items-start gap-4 @5xl:grid-cols-[max(236px,12rem)_minmax(0,1fr)]">
          <DeviceGroups types={types} value={deviceType} choose={chooseDevice} />
          {view !== "categories" && (
            <TabsContent key={view} value={view} className="min-w-0">
              <CaseSearch
                ready={!!categories.data}
                manage={manage}
                unfiltered={cases}
                options={options}
                deviceType={deviceType}
                categoryId={categoryId}
                setCategoryId={setCategoryId}
                resetDevice={() => chooseDevice("")}
              />
            </TabsContent>
          )}
          <TabsContent value="categories" className="min-w-0">
            <CategoryTable choices={choices} findCases={findCases} />
          </TabsContent>
        </div>
      </Tabs>
    </div>
  );
}

function DeviceGroups({ types, value, choose }: { types: string[]; value: string; choose: (value: string) => void }) {
  const options = ["", ...types];
  return (
    <>
      <div className="flex items-center gap-3 @5xl:hidden">
        <span className="text-muted-foreground shrink-0 text-sm">设备分类</span>
        <Select value={value || "all"} onValueChange={(next) => choose(next === "all" ? "" : next)}>
          <SelectTrigger aria-label="设备分类" className="flex-1">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            {options.map((type) => (
              <SelectItem key={type} value={type || "all"}>
                {type || "全部设备"}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <section className="panel hidden p-2 @5xl:block">
        <h2 className="panel-title flex items-center gap-2 px-2 py-3">
          <Boxes className="text-muted-foreground size-4" />
          设备分类
        </h2>
        <div className="space-y-1">
          {options.map((type) => (
            <Button
              key={type}
              variant="ghost"
              aria-pressed={value === type}
              className="h-auto min-h-9 w-full justify-between py-2 text-left font-normal wrap-anywhere whitespace-normal aria-pressed:bg-(--series-primary)/10 aria-pressed:font-medium aria-pressed:text-(--series-primary)"
              onClick={() => choose(type)}
            >
              {type || "全部设备"}
              {value === type && <ChevronRight aria-hidden />}
            </Button>
          ))}
        </div>
      </section>
    </>
  );
}

function CategoryTable({ choices, findCases }: { choices: Category[]; findCases: (category: Category) => void }) {
  return (
    <section className="panel overflow-hidden">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-3.5 @xl:px-5">
        <h2 className="panel-title">缺陷故障类别</h2>
        <span className="text-muted-foreground text-xs">共 {choices.length} 类</span>
      </div>
      <div className="overflow-x-auto">
        <table className="data-table" aria-label="本站故障类别与消缺时限">
          <thead>
            <tr>
              <th>设备分类</th>
              <th>故障类别</th>
              <th className="text-right">消缺时限</th>
              <th>状态</th>
              <th className="text-right">知识中心</th>
            </tr>
          </thead>
          <tbody>
            {choices.map((c) => (
              <tr key={c.id}>
                <td className="min-w-20 wrap-anywhere whitespace-normal">{c.deviceType}</td>
                <td className="font-medium">
                  <div className="max-w-64 [overflow-wrap:anywhere] whitespace-normal">{c.name}</div>
                  <div className="text-muted-foreground text-xs wrap-anywhere whitespace-normal">
                    {c.id}
                    {c.version != null && ` · V${c.version}`}
                  </div>
                </td>
                <td className="text-right">{c.limitHours == null ? "未记录" : `${c.limitHours} 小时`}</td>
                <td className={c.enabled ? "text-(--series-secondary)" : "text-muted-foreground"}>
                  {c.enabled ? "启用" : "停用"}
                </td>
                <td className="text-right">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-(--series-primary)"
                    onClick={() => findCases(c)}
                    aria-label={`查看${c.deviceType}的${c.name}案例`}
                  >
                    查看案例
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!choices.length && <Empty>本站暂无匹配的故障类别。</Empty>}
    </section>
  );
}
