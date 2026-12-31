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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import { restoreButtonFocus } from "../_components/return-focus";
import { Failure } from "../_components/state";
import { DepartmentImpact } from "./department-impact";
import { departmentKinds } from "./department-model";
import { type DepartmentProps, useDepartmentSave } from "./department-save";
import { directorySelectClass, useReviewTitle } from "./directory-actions";

export function DepartmentEditor({ trigger, ...props }: DepartmentProps & { trigger?: HTMLButtonElement | null }) {
  const { data, item } = props;
  const editor = useDepartmentSave(props);
  const { busy, locked, form, edit, trial, unconfirmed, check } = editor;
  const { parents, blocked, error } = check;
  const heading = useReviewTitle(!!trial);
  const createTitle = props.parentId ? "新增下级部门" : "新增部门";
  const saveLabel = item ? "确认保存" : "确认新增";
  const submitLabel = busy ? "正在保存并核对…" : saveLabel;
  const verifyLabel = busy ? "正在重读…" : "重读核对";
  return (
    <Dialog open onOpenChange={(open) => !open && editor.requestClose()}>
      <DialogContent
        className="max-h-[90dvh] grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto] overflow-y-auto wrap-anywhere sm:max-w-2xl"
        showCloseButton={!busy}
        onCloseAutoFocus={trigger ? (event) => restoreButtonFocus(trigger, event) : undefined}
      >
        <DialogHeader>
          <DialogTitle ref={heading} tabIndex={-1}>
            {item ? "修改部门" : createTitle}
            {trial && " · 确认影响"}
          </DialogTitle>
          <DialogDescription className="text-balance">
            {data.stationId} · 目录 V{form.version}
            {item && ` · 部门编号 ${item.id}`}。仅维护虚构部门，不改变登录权限。
          </DialogDescription>
        </DialogHeader>
        <div key={trial ? "review" : "form"} className="min-h-0 space-y-3 overflow-y-auto overscroll-contain p-1">
          {trial ? (
            <DepartmentImpact data={data} trial={trial} />
          ) : (
            <>
              <div className="grid items-start gap-3 sm:grid-cols-2">
                <label htmlFor="department-name" className="grid gap-1.5">
                  <span className="font-medium">部门名称</span>
                  <Input
                    id="department-name"
                    data-edit-start=""
                    value={form.name}
                    required
                    placeholder="同一上级下名称唯一"
                    disabled={locked}
                    onChange={(e) => edit({ name: e.target.value })}
                  />
                </label>
                <label htmlFor="department-code" className="grid gap-1.5">
                  <span className="font-medium">类别编码</span>
                  <Input
                    id="department-code"
                    value={form.code}
                    required
                    placeholder="字母开头，最多 32 位"
                    disabled={locked}
                    onChange={(e) => edit({ code: e.target.value })}
                  />
                </label>
                <div className="space-y-1.5">
                  <span className="block font-medium">部门类型</span>
                  <Select value={form.kind} disabled={locked} onValueChange={(kind) => edit({ kind })}>
                    <SelectTrigger aria-label="部门类型" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent position="popper">
                      {departmentKinds.map((kind) => (
                        <SelectItem key={kind} value={kind}>
                          {kind}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="min-w-0 space-y-1.5">
                  <span className="block font-medium">上级部门</span>
                  <Select
                    value={form.parentId}
                    disabled={locked || !parents.length}
                    onValueChange={(parentId) => edit({ parentId })}
                  >
                    <SelectTrigger aria-label="上级部门" aria-required="true" className={directorySelectClass}>
                      <SelectValue placeholder={parents.length ? "请选择上级部门" : "本站暂无可选上级"} />
                    </SelectTrigger>
                    <SelectContent position="popper" className="max-w-[min(30rem,90vw)]">
                      {parents.map((row) => (
                        <SelectItem
                          key={row.id}
                          value={row.id}
                          textValue={row.name}
                          className="wrap-anywhere whitespace-pre-wrap"
                        >
                          {row.name}（{row.id} · {row.code}）
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {data.departmentSorting && (
                  <label htmlFor="department-sort" className="grid gap-1.5">
                    <span className="font-medium">同级排序</span>
                    <Input
                      id="department-sort"
                      type="number"
                      min={0}
                      max={Number.MAX_SAFE_INTEGER}
                      step={1}
                      value={form.sort ?? ""}
                      placeholder="选填，0 起，留空排最后"
                      disabled={locked}
                      onChange={(e) => edit({ sort: e.target.value === "" ? null : e.target.valueAsNumber })}
                    />
                  </label>
                )}
              </div>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  className="accent-primary size-4"
                  checked={form.enabled}
                  disabled={locked || (form.enabled && blocked.length > 0)}
                  onChange={(e) => edit({ enabled: e.target.checked })}
                />
                启用部门
              </label>
              {blocked.length > 0 && (
                <p className="text-muted-foreground text-sm">暂不能停用，涉及{blocked.join("、")}。</p>
              )}
              {!blocked.length && !form.enabled && (
                <p className="text-muted-foreground text-sm">停用后保留编号与编码，不能再选作上级或分配给人员。</p>
              )}
              {item && item.parentId !== form.parentId && (
                <p className="text-muted-foreground text-sm">更换上级将一并移动下级。</p>
              )}
              {error === "" && check.body.code !== item?.code && (
                <p className="text-muted-foreground text-sm wrap-anywhere">
                  按 {check.body.code} 核对全库重码，试算不保存。
                </p>
              )}
              {editor.dirty && error && !editor.failure && (
                <p role="status" className="text-destructive text-sm">
                  {error}
                </p>
              )}
            </>
          )}
        </div>
        <DialogFooter className="flex-col flex-nowrap sm:flex-col">
          {unconfirmed && trial && (
            <p role="alert" className="text-destructive text-sm">
              部门 {trial.departmentId} 保存结果未确认。请重读核对 V{form.version + 1} 的历史和目录，勿重复提交。
            </p>
          )}
          <Failure failure={editor.failure} onRefresh={editor.requestRefresh} />
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" disabled={busy} onClick={editor.requestClose}>
              {unconfirmed ? "放弃输入并刷新" : "取消"}
            </Button>
            {trial && !unconfirmed && (
              <Button variant="outline" disabled={locked} onClick={() => edit({})}>
                返回修改
              </Button>
            )}
            {trial ? (
              <Button disabled={locked || !!error} onClick={editor.confirm}>
                {unconfirmed ? verifyLabel : submitLabel}
              </Button>
            ) : (
              <Button disabled={locked || !!error} onClick={editor.preview}>
                {busy ? "正在试算…" : "试算影响"}
              </Button>
            )}
          </div>
        </DialogFooter>
        {editor.discardDialog}
      </DialogContent>
    </Dialog>
  );
}
