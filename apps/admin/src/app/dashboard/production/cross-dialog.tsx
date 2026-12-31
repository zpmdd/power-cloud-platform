import { type ReactNode, useEffect, useRef, useState } from "react";

import { Network, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useOperation } from "@/hooks/use-resource";
import { ApiError, errorMessage, jsonRequest } from "@/lib/api";

import { useDiscardChanges } from "../_components/discard-changes";
import { restoreButtonFocus } from "../_components/return-focus";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import {
  type Attempt,
  type Choices,
  crossPath,
  type DispatchSite,
  dispatchProjects,
  type Preview,
  type Project,
  prepareBatch,
  previewDispatch,
  resolveDispatch,
} from "./cross-dispatch";
import { CrossReview, CrossSites, ProjectFields } from "./cross-sites";
import { focusDialogTitle, useStepTitle } from "./dialog-focus";
import type { ProductionTask } from "./production";

type Stage =
  | { step: "edit"; error?: string }
  | { step: "preview"; batch: Preview }
  | { step: "pending"; batch: Attempt; error?: string }
  | { step: "done"; batch: Attempt; tasks: ProductionTask[] };
const titles = { edit: "按项目部下达", preview: "核对本批下达计划", pending: "核对下达回执", done: "已核实整批下达" };

function CrossDialog({
  projects,
  inline,
  error,
  close,
  reload,
}: {
  projects?: Project[];
  inline?: { projectId: string; select: (id: string) => void };
  error?: string;
  close: (refresh: boolean) => void;
  reload: () => void;
}) {
  const { station, month } = useStation();
  const [projectId, setProjectId] = useState("");
  const project = inline
    ? projects?.find((p) => p.id === inline.projectId)
    : (projects?.find((p) => p.id === projectId) ??
      projects?.find((p) => p.sites.some((s) => s.stationId === station.id)) ??
      projects?.[0]);
  const [choices, setChoices] = useState<Choices>(new Map());
  const [stage, setStage] = useState<Stage>({ step: "edit" });
  const { busy, execute, failure } = useOperation();
  const previewButton = useRef<HTMLButtonElement>(null);
  const titleRef = useStepTitle(stage.step);
  const editing = stage.step === "edit";
  const done = stage.step === "done";
  const pending = stage.step === "pending";
  const batch = editing && project ? prepareBatch(project, choices) : undefined;
  const dirty = !done && choices.size > 0;
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    dirty,
    pending
      ? "本批下达结果未核实，关闭后无法继续按原请求号查询或重试。请先核对各站工单，避免重复下达。"
      : "继续将清空本次勾选、方案和日期，尚未下达。",
  );
  useScopeChangeNotice(dirty ? "请先完成按项目部下达，或确认放弃本次选站。" : undefined, {
    month: true,
    navigation: true,
  });

  function dismiss() {
    if (!busy) confirmDiscard(() => close(done || pending));
  }

  function edit(next: Choices) {
    setChoices(next);
    setStage({ step: "edit" });
  }

  function preview() {
    if (!batch || busy) return;
    void execute(async (signal) => {
      try {
        return { step: "preview", batch: await previewDispatch(batch, signal) } as const;
      } catch (reason) {
        return { step: "edit", error: errorMessage(reason) } as const;
      }
    }, setStage);
  }

  function submit(action: "confirm" | "lookup" | "retry") {
    if (busy || (stage.step !== "preview" && stage.step !== "pending")) return;
    if ((action === "confirm") !== (stage.step === "preview")) return;
    void execute(async (signal) => {
      // 首次确认进入互斥操作后才分配请求号，查回执和重试共用原有顺序与快照。
      const attempt = stage.step === "pending" ? stage.batch : { ...stage.batch, requestId: crypto.randomUUID() };
      setStage({ step: "pending", batch: attempt });
      const outcome = await resolveDispatch(attempt, action, signal);
      if (outcome.state === "verified") return { step: "done", batch: attempt, tasks: outcome.tasks } as const;
      if (outcome.state === "rejected") return { step: "edit", error: `整批未下达。${outcome.message}` } as const;
      return { step: "pending", batch: attempt, error: outcome.message } as const;
    }, setStage);
  }

  const problem = failure?.message ?? ((editing || pending) && stage.error);
  const editor = editing && (
    <>
      {!projects && <Pending error={error} reload={reload} />}
      {projects?.length === 0 && <Empty>当前没有可下达的启用站。</Empty>}
      {inline && projects && projects.length > 0 && !project && (
        <ProjectFields expanded projects={projects} select={inline.select} disabled={busy} toggle={dismiss} />
      )}
      {project && projects && (
        <CrossSites
          projects={projects}
          project={project}
          choices={choices}
          month={month}
          disabled={busy}
          collapse={inline ? dismiss : undefined}
          select={(id) => {
            if (id !== project.id)
              confirmDiscard(() => {
                if (inline) inline.select(id);
                else setProjectId(id);
                edit(new Map());
              });
          }}
          change={(next) => {
            if (inline && !next.size) confirmDiscard(() => edit(next));
            else edit(next);
          }}
        />
      )}
    </>
  );
  const warning = problem && (
    <p role="alert" className="text-destructive text-sm [overflow-wrap:anywhere]">
      {problem}
    </p>
  );
  const editActions = editing && projects && (
    <>
      <Button variant="outline" disabled={busy} onClick={() => confirmDiscard(reload)}>
        {inline && <RefreshCw />}
        刷新目录
      </Button>
      <Button ref={previewButton} disabled={!batch || busy} onClick={preview}>
        {busy ? "正在预览…" : "预览下达"}
      </Button>
    </>
  );

  if (inline && editing) {
    return (
      <div className="min-w-0 space-y-3 p-4 text-sm [overflow-wrap:anywhere]">
        {editor}
        {warning}
        <div className="flex flex-wrap items-center gap-2 border-t pt-4">
          <p className="text-muted-foreground min-w-0 flex-[1_1_18rem] text-sm">
            每批 1 至 20 站，每站一个方案。确认后直接下达，不经预审。
          </p>
          <Button variant="outline" disabled={busy} onClick={dismiss}>
            返回本站
          </Button>
          {editActions}
        </div>
        {discardDialog}
      </div>
    );
  }
  return (
    <Dialog open onOpenChange={(open) => !open && dismiss()}>
      <DialogContent
        onOpenAutoFocus={focusDialogTitle}
        onCloseAutoFocus={inline ? (event) => restoreButtonFocus(previewButton.current, event) : undefined}
        showCloseButton={!busy}
        className="max-h-[90dvh] min-w-0 grid-cols-1 overflow-y-auto sm:max-w-2xl"
      >
        <DialogHeader>
          <DialogTitle ref={titleRef} tabIndex={-1}>
            {titles[stage.step]}
          </DialogTitle>
          <DialogDescription>
            {editing ? "同一项目部 1 至 20 个启用站，每站一个方案。" : ""}直接下达，不经预审，不作为正式审批。
          </DialogDescription>
        </DialogHeader>
        <div key={stage.step} className="min-w-0 space-y-3 text-sm wrap-anywhere">
          {editor}
          {!editing && (
            <>
              {stage.step === "preview" && (
                <p className="bg-muted rounded-md p-3">确认后每个勾选站生成 1 张工单，任一站失败则整批不下达。</p>
              )}
              {(pending || done) && (
                <p>
                  请求号 <span className="font-mono text-xs select-all">{stage.batch.requestId}</span>
                </p>
              )}
              {pending && (
                <p role="status">{busy ? "正在核对下达结果…" : "结果未核实。请先查询原回执，勿新建批次重复下达。"}</p>
              )}
              <CrossReview preview={stage.batch} tasks={done ? stage.tasks : undefined} />
            </>
          )}
        </div>
        {warning}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={dismiss}>
            {done ? "完成并刷新" : "关闭"}
          </Button>
          {editActions}
          {stage.step === "preview" && (
            <>
              <Button variant="outline" disabled={busy} onClick={() => edit(choices)}>
                返回修改
              </Button>
              <Button disabled={busy} onClick={() => submit("confirm")}>
                确认下达 {stage.batch.entries.length} 站
              </Button>
            </>
          )}
          {pending && (
            <>
              <Button variant="outline" disabled={busy} onClick={() => submit("retry")}>
                原号重试
              </Button>
              <Button disabled={busy} onClick={() => submit("lookup")}>
                查询原回执
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
      {discardDialog}
    </Dialog>
  );
}

type Catalog = { revision: number; stations?: DispatchSite[]; error?: string; unsupported?: boolean };

function useDispatchCatalog(enabled: boolean) {
  const { role, stations, reload: reloadStations } = useStation();
  const [revision, setRevision] = useState(0);
  const [response, setCatalog] = useState<Catalog | undefined>(undefined);
  const catalog = response?.revision === revision ? response : undefined;
  useEffect(() => {
    if (!enabled || role !== "operator") return;
    const controller = new AbortController();
    const { signal } = controller;
    void jsonRequest<{ stations: DispatchSite[] } | null>(role, crossPath, signal).then(
      (data) => {
        if (!signal.aborted) setCatalog({ revision, stations: data?.stations });
      },
      (reason) => {
        if (!signal.aborted)
          setCatalog({
            revision,
            unsupported: reason instanceof ApiError && reason.status === 404,
            error: errorMessage(reason),
          });
      },
    );
    return () => controller.abort();
  }, [enabled, role, revision]);

  const projects = dispatchProjects(catalog?.stations, stations);
  const error =
    catalog && !projects ? (catalog.error ?? "可派发站点或方案资料不符，请刷新站点及目录后再试。") : undefined;
  function reload() {
    if (catalog && !projects && !catalog.error) reloadStations();
    else setRevision((n) => n + 1);
  }
  return { revision, projects, error, reload, loading: !catalog, unsupported: catalog?.unsupported };
}

export function WorkDispatchScope({
  editable,
  dirty,
  currentProject,
  refresh,
  children,
}: {
  editable: boolean;
  dirty: boolean;
  currentProject?: string;
  refresh: () => void;
  children: ReactNode;
}) {
  const { station } = useStation();
  const { revision, projects, error, loading, unsupported, reload } = useDispatchCatalog(editable);
  const [projectId, setProjectId] = useState<string | undefined>(undefined);
  const stationTasks = useRef<HTMLInputElement>(null);
  const returning = useRef(false);
  useEffect(() => {
    if (projectId !== undefined || !returning.current) return;
    returning.current = false;
    // 返回本站会卸载整段批次表单和原触发按钮，等本站选框重新挂载。
    const toggle = stationTasks.current;
    restoreButtonFocus(toggle);
    if (toggle && toggle.ownerDocument.activeElement === toggle)
      toggle.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [projectId]);
  if (editable && projectId !== undefined) {
    return (
      <CrossDialog
        key={revision}
        projects={projects}
        error={error}
        reload={reload}
        inline={{ projectId, select: setProjectId }}
        close={(refreshNeeded) => {
          returning.current = !refreshNeeded;
          setProjectId(undefined);
          if (refreshNeeded) refresh();
        }}
      />
    );
  }
  const available = editable && !unsupported;
  const disabled = !available || dirty || !projects?.length;
  const local = projects?.find((p) => p.sites.some((site) => site.stationId === station.id));
  let help = "";
  if (dirty) help = "请先提交或重置本站修改，再切换电站任务。";
  else if (loading) help = "正在读取可下达电站…";
  else if (!projects?.length) help = "当前没有可下达的启用站。";
  return (
    <>
      <div className="min-w-0 space-y-2 px-4 pt-4 text-sm">
        <ProjectFields
          projects={projects ?? []}
          stationLabel={`${currentProject ?? "本站未提供"} · ${station.name}（本站）`}
          disabled={disabled}
          select={setProjectId}
          toggleRef={stationTasks}
          toggle={() => setProjectId(local?.id ?? "")}
        />
        {available && help && (!error || dirty) && <p className="text-muted-foreground text-sm">{help}</p>}
        {editable && unsupported && <p className="text-muted-foreground text-xs">当前仅支持本站下达。</p>}
        {available && error && !dirty && <Pending error={error} reload={reload} />}
      </div>
      {children}
    </>
  );
}

export function CrossDispatchButton({ refresh }: { refresh: () => void }) {
  const { role } = useStation();
  const [open, setOpen] = useState(false);
  const { revision, projects, error, loading, unsupported, reload } = useDispatchCatalog(true);
  if (role !== "operator" || unsupported || (!open && loading)) return null;
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Network />
        按项目部下达
      </Button>
      {open && (
        <CrossDialog
          key={revision}
          projects={projects}
          error={error}
          reload={reload}
          close={(reload) => {
            setOpen(false);
            if (reload) refresh();
          }}
        />
      )}
    </>
  );
}
