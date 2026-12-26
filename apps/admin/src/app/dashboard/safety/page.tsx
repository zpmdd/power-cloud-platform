"use client";

import { useState } from "react";

import { ClipboardPlus, FileUp, Plus } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";

import { PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { useBusinessView } from "../_components/workspace/business-view";
import { useSafetyTabs } from "../_components/workspace/safety-tabs";
import { CreateDialog } from "./_components/create-dialog";
import { DetailDialog } from "./_components/detail-dialog";
import { HazardImportDialog, HazardTemplate } from "./_components/hazard-import";
import { Records } from "./_components/records";
import { SafetyReport } from "./_components/report";
import {
  type DialogState,
  type Hazard,
  type Inspection,
  kindOf,
  type SafetyRecord,
  safetyPath,
  weeksInMonth,
} from "./_components/safety";
import { useSafetyReport } from "./_components/use-safety-report";

const scopeHints = {
  operator: "安排和执行检查、登记隐患、调整责任人与期限、提交整改",
  reviewer: "复查整改、退回补充和归档检查",
  manager: "授权站点只读",
};

const projectLabel = (name: string) => (name ? `「${name}」` : "全部项目部");

export default function SafetyPage() {
  const { station, role, month, update } = useStation();
  const entry = useBusinessView();
  const ledgerFirst = entry === "hazards" || entry === "safety-checks";
  const [tab, setTab] = useState(
    entry === "hazards" || (!ledgerFirst && role === "reviewer") ? "hazards" : "inspections",
  );
  const tabs = useSafetyTabs("safety", tab, setTab);
  const [project, setProject] = useState("");
  const weeks = weeksInMonth(month);
  const [selectedWeek, setSelectedWeek] = useState(() =>
    entry === "safety-week" ? (weeks.find((item) => item.start.startsWith(month)) ?? weeks[0]).value : "",
  );
  const [dialog, setDialog] = useState<DialogState | undefined>(undefined);
  const week =
    selectedWeek &&
    (
      weeks.find((item) => item.value === selectedWeek) ??
      weeks.find((item) => item.start.startsWith(month)) ??
      weeks[0]
    ).value;
  const inspections = useResource<Inspection[]>(role, safetyPath(station.id, "inspections"));
  const hazards = useResource<Hazard[]>(role, safetyPath(station.id, "hazards"));
  const report = useSafetyReport(week, project);
  const projects = [
    ...new Set(
      [
        project,
        ...(inspections.data ?? []).filter((row) => row.stationId === station.id).map((row) => row.project),
        ...(hazards.data ?? []).filter((row) => row.stationId === station.id).map((row) => row.project),
      ].filter(Boolean),
    ),
  ];

  function refresh() {
    inspections.reload();
    hazards.reload();
    report.reload();
  }

  function saved(row: SafetyRecord, message: string) {
    if (project && row.project !== project) setProject("");
    setTab(kindOf(row));
    setDialog(undefined);
    refresh();
    toast.success(message, { description: `${station.name} · #${row.id.slice(0, 8)}` });
  }

  const dialogProps = { saved, refresh, close: () => setDialog(undefined) };

  const summary = (
    <SafetyReport
      report={report}
      week={week}
      changeWeek={setSelectedWeek}
      project={project}
      showStation={() => setProject("")}
      openRecord={(kind, id) => setDialog({ type: "detail", kind, id })}
    />
  );
  if (tabs.pending) return tabs.pending;
  return (
    <div {...tabs.interactions} className="space-y-5">
      {tabs.destination}
      <PageHeading
        title="安全隐患管理"
        detail={
          <>
            {station.name} · 虚构演示 · {scopeHints[role]}
          </>
        }
        reload={refresh}
      >
        <Select
          value={project ? `#${project}` : "*"}
          onValueChange={(value) => setProject(value === "*" ? "" : value.slice(1))}
        >
          <SelectTrigger
            className="max-w-48 *:data-[slot=select-value]:min-w-0"
            aria-label="按项目部筛选台账和统计"
            title={projectLabel(project)}
          >
            <SelectValue>
              <span className="truncate whitespace-pre">{projectLabel(project)}</span>
            </SelectValue>
          </SelectTrigger>
          <SelectContent position="popper" className="max-w-[min(30rem,90vw)]">
            <SelectItem value="*" title="全部项目部">
              全部项目部
            </SelectItem>
            {projects.map((name) => (
              <SelectItem
                key={name}
                value={`#${name}`}
                textValue={name}
                title={projectLabel(name)}
                className="wrap-anywhere whitespace-pre-wrap"
              >
                {projectLabel(name)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {role === "operator" ? (
          <>
            <Button variant="outline" onClick={() => setDialog({ type: "create", kind: "inspections" })}>
              <ClipboardPlus />
              新建检查
            </Button>
            <Button variant="outline" onClick={() => setDialog({ type: "import" })}>
              <FileUp />
              导入隐患 CSV
            </Button>
            <Button onClick={() => setDialog({ type: "create", kind: "hazards" })}>
              <Plus />
              登记隐患
            </Button>
          </>
        ) : (
          <HazardTemplate />
        )}
      </PageHeading>

      {!ledgerFirst && summary}
      <Tabs value={tab} onValueChange={tabs.onValueChange} className="panel gap-0 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-1 @xl:px-4">
          <TabsList variant="line" aria-label="安全管理台账">
            <TabsTrigger value="inspections">安全生产检查</TabsTrigger>
            <TabsTrigger value="hazards">隐患排查治理</TabsTrigger>
          </TabsList>
          <span className="text-muted-foreground px-1.5 text-xs">台账按当前状态展示</span>
        </div>
        {(["inspections", "hazards"] as const).map((kind) => {
          const resource = kind === "inspections" ? inspections : hazards;
          return (
            <TabsContent key={kind} value={kind} forceMount className="min-w-0 data-[state=inactive]:hidden">
              {resource.data ? (
                <Records
                  kind={kind}
                  items={resource.data}
                  project={project}
                  period={report.data}
                  expectedPeriod={week || month}
                  open={setDialog}
                />
              ) : (
                <Pending {...resource} />
              )}
            </TabsContent>
          );
        })}
      </Tabs>
      {ledgerFirst && summary}

      {dialog?.type === "import" && role === "operator" && (
        <HazardImportDialog
          close={dialogProps.close}
          refresh={refresh}
          imported={(rows) => {
            if (project && rows.some((row) => row.project !== project)) setProject("");
            setTab("hazards");
            refresh();
          }}
          openRecord={(id) => setDialog({ type: "detail", kind: "hazards", id })}
          openReport={(period, selected) => {
            update({ month: period });
            setSelectedWeek(selected);
            setDialog(undefined);
          }}
        />
      )}
      {dialog?.type === "create" && role === "operator" && (
        <CreateDialog
          {...dialogProps}
          refresh={() => {
            setDialog(undefined);
            refresh();
          }}
          kind={dialog.kind}
          inspections={inspections}
          inspectionId={dialog.inspectionId}
          project={project}
        />
      )}
      {dialog?.type === "detail" && (
        <DetailDialog
          {...dialogProps}
          key={dialog.kind + dialog.id}
          kind={dialog.kind}
          id={dialog.id}
          edit={dialog.edit}
          open={setDialog}
        />
      )}
    </div>
  );
}
