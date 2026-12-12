import { type FormEvent, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useOperation, type useResource } from "@/hooks/use-resource";

import { useStation } from "../../_components/scope";
import { Failure } from "../../_components/state";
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
      setInvalid("除项目部外，请填写所有字段，不能只输入空格。");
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
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>{checks ? "新建安全生产检查" : "登记隐患"}</DialogTitle>
          <DialogDescription>{station.name} · 仅填写虚构演示信息</DialogDescription>
        </DialogHeader>
        <form id="safety-create" className="min-w-0 space-y-4" onSubmit={submit}>
          <fieldset className="grid min-w-0 gap-4 sm:grid-cols-2" disabled={blocked}>
            {!checks && (
              <div className="min-w-0 space-y-2 sm:col-span-2">
                <Label htmlFor="safety-source">隐患来源</Label>
                <Select
                  value={source || "independent"}
                  disabled={blocked}
                  onValueChange={(value) => setSource(value === "independent" ? "" : value)}
                >
                  <SelectTrigger id="safety-source" className="w-full min-w-0">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent position="popper" className="max-w-(--radix-select-trigger-width)">
                    <SelectItem value="independent">独立登记</SelectItem>
                    {options.map((item) => (
                      <SelectItem key={item.id} value={item.id}>
                        <span className="truncate">
                          {item.checkedDate} · #{item.id.slice(0, 8)} · {item.content}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {!inspections.data && !inspections.error && <p role="status">正在加载可关联的检查…</p>}
                {inspections.error && (
                  <div role="alert" className="text-destructive flex flex-wrap items-center gap-2 text-xs">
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
                  <p className="text-muted-foreground text-xs [overflow-wrap:anywhere]">
                    沿用检查的项目部和实际检查日。检查单位为{linked.unit}。
                  </p>
                )}
                {!source && <p className="text-muted-foreground text-xs">可关联已执行且尚未归档的检查。</p>}
              </div>
            )}
            <div className="min-w-0 space-y-2">
              <Label htmlFor="safety-project">项目部{!linked && "（选填）"}</Label>
              <Input
                id="safety-project"
                name="project"
                maxLength={1000}
                readOnly={Boolean(linked)}
                value={linked ? linked.project || "未指定项目部" : projectName}
                onChange={(event) => setProjectName(event.target.value)}
              />
            </div>
            {checks ? (
              <>
                <div className="min-w-0 space-y-2">
                  <Label htmlFor="safety-unit">检查单位</Label>
                  <Input id="safety-unit" name="unit" required maxLength={1000} />
                </div>
                <div className="min-w-0 space-y-2 sm:col-span-2">
                  <Label htmlFor="safety-plan">计划检查日期</Label>
                  <Input
                    id="safety-plan"
                    name="plannedDate"
                    type="date"
                    defaultValue={today()}
                    min="1000-01-01"
                    max="9999-12-31"
                    required
                  />
                </div>
              </>
            ) : (
              <>
                <div className="min-w-0 space-y-2">
                  <Label htmlFor="safety-owner">整改责任人</Label>
                  <Input id="safety-owner" name="owner" required maxLength={1000} />
                </div>
                <div className="min-w-0 space-y-2">
                  <Label htmlFor="safety-found">发现日期</Label>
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
                <div className="min-w-0 space-y-2">
                  <Label htmlFor="safety-due">整改期限</Label>
                  <Input
                    id="safety-due"
                    name="dueDate"
                    type="date"
                    min={foundDate || "1000-01-01"}
                    max="9999-12-31"
                    required
                    value={due}
                    aria-invalid={badDate}
                    onChange={(event) => setDue(event.target.value)}
                  />
                  {badDate && (
                    <p role="alert" className="text-destructive text-xs">
                      整改期限不能早于发现日期。
                    </p>
                  )}
                </div>
                <div className="min-w-0 space-y-2 sm:col-span-2">
                  <Label htmlFor="safety-location">隐患位置</Label>
                  <Input id="safety-location" name="location" required maxLength={1000} />
                </div>
              </>
            )}
            <div className="min-w-0 space-y-2 sm:col-span-2">
              <Label htmlFor="safety-content">{checks ? "检查内容" : "隐患描述"}</Label>
              <Textarea
                className="min-h-24"
                id="safety-content"
                name={checks ? "content" : "description"}
                required
                maxLength={1000}
              />
            </div>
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
            {busy ? "保存中…" : "确认保存"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
