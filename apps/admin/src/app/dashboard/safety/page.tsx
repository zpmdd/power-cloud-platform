"use client";

import { useEffect, useRef, useState } from "react";

import { ClipboardPlus, FileUp, Plus, RefreshCw } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";

import { PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { ViewHint } from "../_components/view-hint";
import { useBusinessView } from "../_components/workspace/business-view";
import { useSafetyTabs } from "../_components/workspace/safety-tabs";
import { CreateDialog } from "./_components/create-dialog";
import { DetailDialog } from "./_components/detail-dialog";
import { HazardImportDialog, HazardTemplate } from "./_components/hazard-import";
import { activePlans } from "./_components/inspection-cancellation";
import { CancelInspectionDialog, InspectionArchive } from "./_components/inspection-dialogs";
import { ProjectReport } from "./_components/project-report";
import { Records, restoreLedgerFocus } from "./_components/records";
import { ReportPeriod, restoreMetricFocus, SafetyReport } from "./_components/report";
import {
  type DialogState,
  type Hazard,
  type Inspection,
  kindOf,
  reportWeek,
  type SafetyRecord,
  safetyPath,
} from "./_components/safety";
import { ProjectSelect } from "./_components/scope-select";
import { useSafetyReport } from "./_components/use-safety-report";
import styles from "./management.module.css";

type LedgerEntry = { trigger: HTMLButtonElement; stationId: string; tab: string; reportQuery?: string };

export default function SafetyPage() {
  const { station, role, month, update } = useStation();
  const entry = useBusinessView();
  const ledgerFirst = entry === "hazards" || entry === "safety-checks";
  const [tab, setTab] = useState(
    entry === "hazards" || (!ledgerFirst && role === "reviewer") ? "hazards" : "inspections",
  );
  const tabs = useSafetyTabs("safety", tab, setTab);
  const reportFirst = entry === "safety-week" || entry === "safety-month";
  const [initialMonth] = useState(month);
  const [revision, setRevision] = useState(0);
  const [reportProject, setReportProject] = useState("");
  const [department, setDepartment] = useState("");
  const [ledgerProjects, setLedgerProjects] = useState({ inspections: "", hazards: "" });
  const ledgerProject = tab === "hazards" ? ledgerProjects.hazards : ledgerProjects.inspections;
  const project = ledgerFirst ? ledgerProject : reportProject;
  function setProject(value: string, kind = tab) {
    if (ledgerFirst) setLedgerProjects((current) => ({ ...current, [kind]: value }));
    else {
      setReportProject(value);
      setDepartment("");
    }
  }
  const [weekly, setWeekly] = useState(entry === "safety-week");
  const [preferredWeek, preferWeek] = useState("");
  const recentWeek = reportWeek(month, preferredWeek);
  const week = weekly ? recentWeek : "";
  function setSelectedWeek(next: string) {
    setWeekly(Boolean(next));
    if (next || !reportFirst) preferWeek(next);
  }
  const [dialog, setDialog] = useState<DialogState | undefined>(undefined);
  const ledgerEntry = useRef<LedgerEntry | null>(null);
  const pendingReturn = useRef<LedgerEntry | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const activeTab = useRef<HTMLButtonElement>(null);
  const includeCancellation = role === "operator" && (ledgerFirst || reportFirst);
  const plans = useResource<Inspection[]>(
    role,
    safetyPath(station.id, includeCancellation ? activePlans : "inspections"),
  );
  const legacy = includeCancellation && plans.errorStatus === 400;
  const original = useResource<Inspection[]>(role, legacy ? safetyPath(station.id, "inspections") : null);
  const inspections = legacy ? original : plans;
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

  // 从台账或报表进入时记住首次入口，联查替换弹窗时沿用它。
  function openLedger(next: DialogState, trigger?: HTMLButtonElement, reportQuery?: string) {
    ledgerEntry.current = trigger ? { trigger, stationId: station.id, tab, reportQuery } : null;
    setDialog(next);
  }

  function closeDialog(destination?: string) {
    const origin = ledgerEntry.current;
    pendingReturn.current = origin && destination ? { ...origin, tab: destination } : origin;
    ledgerEntry.current = null;
    setDialog(undefined);
  }

  const current = tab === "inspections" ? inspections : hazards;
  const loading = !current.data && !current.error;
  useEffect(() => {
    const origin = pendingReturn.current;
    if (!origin) return;
    pendingReturn.current = null;
    if (dialog || origin.stationId !== station.id || origin.tab !== tab) return;
    // 明细窗已被来源详情替换。只回同一报表的原指标，不转到台账工具栏。
    if (origin.reportQuery !== undefined) {
      restoreMetricFocus(origin.trigger, origin.reportQuery, report.query);
      return;
    }
    if (restoreLedgerFocus(origin.trigger, loading, addButton.current, activeTab.current) === "waiting") {
      pendingReturn.current = origin;
    }
  }, [dialog, loading, station.id, tab, report.query]);

  function refresh() {
    setRevision((value) => value + 1);
    inspections.reload();
    hazards.reload();
    report.reload();
  }

  function saved(row: SafetyRecord, message: string) {
    const target = kindOf(row);
    if (ledgerFirst) {
      if (ledgerProjects[target] && row.project !== ledgerProjects[target]) setProject("", target);
    } else if (project && row.project !== project) setProject("");
    setTab(target);
    closeDialog(target);
    refresh();
    toast.success(message, { description: `${station.name} · #${row.id.slice(0, 8)}` });
  }

  const dialogProps = { saved, refresh, close: () => closeDialog() };

  const summary = (
    <SafetyReport
      periodInHeading={reportFirst}
      report={report}
      week={week}
      changeWeek={setSelectedWeek}
      project={project}
      showStation={() => setProject("")}
      openRecord={(kind, id, trigger) => openLedger({ type: "detail", kind, id }, trigger, report.query)}
    />
  );
  if (tabs.pending) return tabs.pending;
  return (
    <div {...tabs.interactions} data-safety="" className={`${styles.page} space-y-4`}>
      {tabs.destination}
      {reportFirst ? (
        <div className="work-heading">
          <div className="work-heading-info">
            <h1>安全管理报表</h1>
            {role === "manager" && <span>只读</span>}
          </div>
          <div className="work-heading-actions">
            <ReportPeriod week={week} selectWeek={recentWeek} changeWeek={setSelectedWeek} />
            <ViewHint text="刷新数据">
              <Button type="button" size="icon-sm" variant="outline" aria-label="刷新数据" onClick={refresh}>
                <RefreshCw aria-hidden />
              </Button>
            </ViewHint>
          </div>
        </div>
      ) : (
        <PageHeading title="安全隐患管理" detail={role === "manager" ? "只读" : null} reload={refresh}>
          {!ledgerFirst && (
            <ProjectSelect value={project} change={setProject} projects={projects} label="按项目部筛选台账和统计" />
          )}
          {!ledgerFirst &&
            (role === "operator" ? (
              <>
                <Button
                  ref={tab === "inspections" ? addButton : undefined}
                  variant="outline"
                  onClick={(event) => openLedger({ type: "create", kind: "inspections" }, event.currentTarget)}
                >
                  <ClipboardPlus />
                  新建检查
                </Button>
                <Button variant="outline" onClick={() => setDialog({ type: "import" })}>
                  <FileUp />
                  导入隐患 CSV
                </Button>
                <Button
                  ref={tab === "hazards" ? addButton : undefined}
                  onClick={(event) => openLedger({ type: "create", kind: "hazards" }, event.currentTarget)}
                >
                  <Plus />
                  登记隐患
                </Button>
              </>
            ) : (
              <HazardTemplate />
            ))}
        </PageHeading>
      )}

      {reportFirst ? (
        <>
          <ProjectReport
            key={JSON.stringify([month, recentWeek, department, project, revision])}
            recentWeek={recentWeek}
            week={week}
            projects={projects}
            department={department}
            project={project}
            initialMonth={initialMonth}
            apply={(target, nextWeek, name, nextDepartment) => {
              if (target !== month) update({ month: target });
              setSelectedWeek(nextWeek);
              setReportProject(name);
              setDepartment(nextDepartment);
              setRevision((value) => value + 1);
              report.reload();
            }}
          />
          <details className="min-w-0">
            <summary className="cursor-pointer py-2 text-sm font-medium wrap-anywhere">
              统计汇总、明细与导出 · {week || month} · {project ? `「${project}」` : "全站"}
            </summary>
            {summary}
          </details>
        </>
      ) : (
        !ledgerFirst && summary
      )}
      <Tabs value={tab} onValueChange={tabs.onValueChange} className="panel gap-0 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-1 @xl:px-4">
          {reportFirst && (
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 py-2">
              <h2 className="panel-title">检查与隐患台账</h2>
              {project && <span className="text-muted-foreground text-sm wrap-anywhere">「{project}」</span>}
            </div>
          )}
          <TabsList variant="line" aria-label="安全管理台账">
            <TabsTrigger ref={tab === "inspections" ? activeTab : undefined} value="inspections">
              安全生产检查
            </TabsTrigger>
            <TabsTrigger ref={tab === "hazards" ? activeTab : undefined} value="hazards">
              隐患排查治理
            </TabsTrigger>
          </TabsList>
        </div>
        {(["inspections", "hazards"] as const).map((kind) => {
          const resource = kind === "inspections" ? inspections : hazards;
          return (
            <TabsContent key={kind} value={kind} forceMount className="min-w-0 data-[state=inactive]:hidden">
              <Records
                kind={kind}
                items={resource.data}
                errorMessage={resource.error}
                refresh={resource.reload}
                project={ledgerFirst ? ledgerProjects[kind] : project}
                changeProject={ledgerFirst ? (name) => setProject(name, kind) : undefined}
                projects={projects}
                toolbar={ledgerFirst || reportFirst}
                period={report.data}
                expectedPeriod={week || month}
                open={openLedger}
                addRef={tab === kind ? addButton : undefined}
              />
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
            const selected = ledgerFirst ? ledgerProjects.hazards : project;
            if (selected && rows.some((row) => row.project !== selected)) setProject("", "hazards");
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
            dialogProps.close();
            refresh();
          }}
          kind={dialog.kind}
          inspections={inspections}
          inspectionId={dialog.inspectionId}
          project={project}
        />
      )}
      {dialog?.type === "inspectionArchive" && <InspectionArchive close={dialogProps.close} open={setDialog} />}
      {dialog?.type === "cancelPlan" && role === "operator" && dialog.row.stationId === station.id && (
        <CancelInspectionDialog
          row={dialog.row}
          close={dialogProps.close}
          open={setDialog}
          refresh={inspections.reload}
          done={({ saved, active }) => {
            inspections.replace(active);
            setDialog({ type: "detail", kind: "inspections", id: saved.id, archive: true });
            toast.success("误排计划已撤销，原号档案已保留", {
              description: `${station.name} · #${saved.id} · V${saved.version}`,
            });
          }}
        />
      )}
      {dialog?.type === "detail" && (
        <DetailDialog
          {...dialogProps}
          key={dialog.kind + dialog.id}
          kind={dialog.kind}
          id={dialog.id}
          edit={dialog.edit}
          archive={dialog.archive}
          open={setDialog}
        />
      )}
    </div>
  );
}
