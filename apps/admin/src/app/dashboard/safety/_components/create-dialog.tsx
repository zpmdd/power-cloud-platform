import { type FormEvent, useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useOperation, type useResource } from "@/hooks/use-resource";

import { useStation } from "../../_components/scope";
import { Failure } from "../../_components/state";
import { AssignmentFields, PlanFields } from "./record-fields";
import { createBody, type DialogProps, type Inspection, type Kind, postRecord, today } from "./safety";

type Props = DialogProps & {
  kind: Kind;
  inspections: ReturnType<typeof useResource<Inspection[]>>;
  inspectionId?: string;
  project: string;
};

export function CreateDialog({ kind, inspections, inspectionId, project, close, refresh, saved }: Props) {
  const { role, station } = useStation();
  const { busy, failure, execute } = useOperation();
  const [source, setSource] = useState(inspectionId ?? "");
  const [projectName, setProjectName] = useState(project);
  const [found, setFound] = useState(today);
  const [due, setDue] = useState("");
  const [invalid, setInvalid] = useState("");
  const checks = kind === "inspections";
  const options = inspections.data?.filter((item) => item.status === "executed") ?? [];
  const linked = options.find((item) => item.id === source);
  const hazardTitle = linked ? "登记关联隐患" : "登记隐患";
  const saveLabel = checks ? "创建计划" : "登记隐患";
  const foundDate = linked?.checkedDate ?? found;
  const badDate = Boolean(due && foundDate && due < foundDate);
  const blocked = busy || Boolean(failure?.conflict) || role !== "operator";
  const missingLink = Boolean(source && !linked);
  const canSave = !blocked && !badDate && !missingLink;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSave) return;
    const body = createBody(kind, new FormData(event.currentTarget), source);
    if (Object.entries(body).some(([name, value]) => name !== "project" && !value)) {
      setInvalid("请填写所有必填项，不能只输入空格。");
      return;
    }
    setInvalid("");
    void execute(
      (signal) => postRecord(role, station.id, kind, signal, body),
      (row) => saved(row, checks ? "已创建检查计划" : "已登记隐患，等待整改"),
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value && !busy) close();
      }}
    >
      <DialogContent aria-describedby={undefined} className="sm:max-w-xl" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>{checks ? "新建安全生产检查" : hazardTitle}</DialogTitle>
        </DialogHeader>
        <form id="safety-create" className="min-w-0 space-y-4" onSubmit={submit} onInput={() => setInvalid("")}>
          <fieldset className="grid min-w-0 gap-4 sm:grid-cols-2" disabled={blocked}>
            {checks ? (
              <PlanFields project={project} />
            ) : (
              <>
                <div className="min-w-0 space-y-2 sm:col-span-2">
                  <Label htmlFor="safety-source">隐患来源</Label>
                  <Select
                    value={source || "independent"}
                    disabled={blocked}
                    onValueChange={(value) => setSource(value === "independent" ? "" : value)}
                  >
                    <SelectTrigger
                      id="safety-source"
                      className="w-full min-w-0 data-[size=default]:h-auto *:data-[slot=select-value]:line-clamp-none *:data-[slot=select-value]:min-w-0"
                    >
                      <SelectValue>
                        {linked && (
                          <span className="text-left wrap-anywhere whitespace-normal">
                            {linked.checkedDate} · #{linked.id}
                          </span>
                        )}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent position="popper" className="max-w-(--radix-select-trigger-width)">
                      <SelectItem value="independent">独立登记</SelectItem>
                      <SelectGroup>
                        {inspections.data && (
                          <SelectLabel>{options.length ? "已执行、未归档的检查" : "暂无可关联的检查"}</SelectLabel>
                        )}
                        {options.map((item) => (
                          <SelectItem key={item.id} value={item.id}>
                            <span className="wrap-anywhere whitespace-normal">
                              {item.checkedDate} · #{item.id} · {item.content}
                            </span>
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                  {!inspections.data && !inspections.error && <p role="status">正在加载可关联的检查…</p>}
                  {inspections.error && (
                    <div role="alert" className="text-destructive flex flex-wrap items-center gap-2 text-sm">
                      {inspections.error}
                      <Button type="button" size="sm" variant="outline" onClick={inspections.reload}>
                        重试
                      </Button>
                    </div>
                  )}
                  {missingLink && inspections.data && (
                    <Failure
                      failure={{ conflict: true, message: "关联检查已变化，请刷新后重试。" }}
                      onRefresh={refresh}
                    />
                  )}
                  {linked && (
                    <details className="text-sm wrap-anywhere">
                      <summary className="cursor-pointer">检查单位 · {linked.unit}</summary>
                      <p className="mt-1 whitespace-pre-wrap">{linked.content}</p>
                    </details>
                  )}
                </div>
                <div className="min-w-0 space-y-2">
                  <Label htmlFor="safety-project">项目部{linked ? "（同检查）" : "（选填）"}</Label>
                  <Input
                    id="safety-project"
                    name="project"
                    maxLength={1000}
                    readOnly={Boolean(linked)}
                    value={linked ? linked.project || "未填项目部" : projectName}
                    onChange={(event) => setProjectName(event.target.value)}
                  />
                </div>
                <div className="min-w-0 space-y-2">
                  <Label htmlFor="safety-found">发现日期{linked && "（同检查）"}</Label>
                  <Input
                    id="safety-found"
                    name="foundDate"
                    type="date"
                    min="1000-01-01"
                    max={today()}
                    value={foundDate}
                    readOnly={Boolean(linked)}
                    required
                    onChange={(event) => setFound(event.target.value)}
                  />
                </div>
                <AssignmentFields foundDate={foundDate} due={due} changeDue={setDue} />
                <div className="min-w-0 space-y-2 sm:col-span-2">
                  <Label htmlFor="safety-location">隐患位置</Label>
                  <Input id="safety-location" name="location" required maxLength={1000} />
                </div>
                <div className="min-w-0 space-y-2 sm:col-span-2">
                  <Label htmlFor="safety-content">隐患描述</Label>
                  <Textarea className="min-h-24" id="safety-content" name="description" required maxLength={1000} />
                </div>
              </>
            )}
          </fieldset>
          {invalid && (
            <p role="alert" className="text-destructive text-sm">
              {invalid}
            </p>
          )}
          <Failure failure={failure} onRefresh={refresh} />
        </form>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={close}>
            取消
          </Button>
          <Button type="submit" form="safety-create" disabled={!canSave}>
            {busy ? "保存中…" : saveLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
