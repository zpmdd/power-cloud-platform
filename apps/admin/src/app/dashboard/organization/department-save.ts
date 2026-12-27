import { useState } from "react";

import { toast } from "sonner";

import { useOperation } from "@/hooks/use-resource";
import { ApiError, jsonRequest, stationPath } from "@/lib/api";

import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { canEditDepartments, checkDepartment, departmentForm, sameFields } from "./department-model";
import {
  type DepartmentReceipt,
  matchesDepartmentDirectory,
  matchesDepartmentHistory,
  matchesDepartmentPreview,
} from "./department-receipt";
import type { Adjustment } from "./history-model";
import type { Department, DepartmentPreview, EditorProps } from "./organization";

export type DepartmentProps = Omit<EditorProps, "save"> & {
  item?: Department;
  parentId?: string;
  close: () => void;
  save: (next: DepartmentReceipt, id: string) => void;
};

export function useDepartmentSave({ data, item, parentId, readOnly, save, close, refresh }: DepartmentProps) {
  const { role, station } = useStation();
  const [initial] = useState(() => departmentForm(data.version, item, parentId));
  const [form, setForm] = useState(initial);
  const [trial, setTrial] = useState<DepartmentPreview>();
  const [unconfirmed, setUnconfirmed] = useState(false);
  const { execute, failure, busy } = useOperation();
  const [showError, setShowError] = useState(false);
  const check = checkDepartment(data, form, item);
  const { body } = check;
  const dirty = !sameFields(form, initial);
  const stale = form.version !== data.version || !canEditDepartments(data, station.id, role, readOnly);
  const locked = busy || stale || !!failure?.conflict;
  const root = stationPath(station.id, "organization");
  const path = item ? `${root}/departments/${encodeURIComponent(item.id)}` : `${root}/departments`;
  const expected = form.version + 1;
  let notice = dirty ? "部门资料尚未保存，请先完成或取消编辑。" : undefined;
  if (busy) notice = "正在处理部门资料，请稍候。";
  else if (unconfirmed) notice = "部门保存结果未确认，请先重读核对。";
  useScopeChangeNotice(notice, { navigation: true });
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    dirty || unconfirmed,
    unconfirmed && trial
      ? `部门 ${trial.departmentId} 可能已保存。继续将清除输入并刷新目录，请核对调整历史 V${expected}，勿重复提交。`
      : "将放弃本次尚未保存的部门修改。",
  );

  function edit(fields: Partial<typeof form>) {
    if (locked || unconfirmed) return;
    setTrial(undefined);
    setShowError(false);
    setForm({ ...form, ...fields });
  }

  function preview() {
    if (locked || unconfirmed || trial || check.error) return;
    setShowError(true);
    void execute(async (signal) => {
      const result = await jsonRequest<DepartmentPreview>(role, `${path}/preview`, signal, { method: "POST", body });
      if (!matchesDepartmentPreview(data, body, item, result))
        throw new ApiError("试算结果与本站版本、部门或影响明细不符，请重新试算。", 502);
      return result;
    }, setTrial);
  }

  async function reread(signal: AbortSignal, proposal: DepartmentPreview) {
    const id = encodeURIComponent(proposal.departmentId);
    const history = await jsonRequest<Adjustment[]>(role, `${root}/departments/${id}/history`, signal);
    if (!matchesDepartmentHistory(history, proposal)) throw new ApiError("尚未核对到相符的部门调整历史。", 502);
    const next = await jsonRequest<DepartmentReceipt>(role, root, signal);
    if (!matchesDepartmentDirectory(data, proposal, next, false))
      throw new ApiError("最新目录与试算版本或内容不符，请刷新并核对后续调整。", 502);
    return next;
  }

  function confirm() {
    if (locked || !trial || check.error || !matchesDepartmentPreview(data, body, item, trial)) return;
    const id = trial.departmentId;
    void execute(
      async (signal) => {
        // 已发出但无法核实的确认只能重读。不能以新版本或换一个编号再次保存。
        if (unconfirmed) return reread(signal, trial);
        let received = false;
        try {
          const next = await jsonRequest<DepartmentReceipt>(role, path, signal, {
            method: item ? "PUT" : "POST",
            body,
          });
          received = true;
          if (!matchesDepartmentDirectory(data, trial, next, true)) throw new ApiError("部门保存回执不符。", 502);
          return await reread(signal, trial);
        } catch (error) {
          if (!received && error instanceof ApiError && [400, 401, 403, 404, 409].includes(error.status)) throw error;
          if (!signal.aborted) setUnconfirmed(true);
          throw new ApiError("未能核实保存回执或最新目录。", 502);
        }
      },
      (next) => {
        save(next, id);
        toast.success(`虚构部门已${item ? "更新" : "新增"} · ${id}`, {
          description: `已核对本站目录与调整历史 V${expected}，登录权限未改变。`,
        });
      },
    );
  }

  const error = showError ? failure : undefined;
  return {
    form,
    check,
    edit,
    preview,
    trial,
    confirm,
    busy,
    locked,
    dirty,
    unconfirmed,
    discardDialog,
    failure: stale ? { message: "本站目录、版本或编辑权限已变化，请重新加载。", conflict: true } : error,
    requestClose: () => !busy && confirmDiscard(unconfirmed ? refresh : close),
    requestRefresh: () => !busy && confirmDiscard(refresh),
  };
}
