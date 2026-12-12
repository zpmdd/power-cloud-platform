import { useState } from "react";

import { toast } from "sonner";

import { useOperation } from "@/hooks/use-resource";
import { ApiError, jsonRequest, stationPath } from "@/lib/api";

import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Failure } from "../_components/state";
import { type Directory, type EditorProps, type Impact, type Profile, same } from "./organization";
import { usePreview } from "./use-preview";

type Input = Omit<Profile, "id"> & { version: number };
type Trial = Impact & { stationId: string; version: number; applied: boolean; created?: boolean };
type Receipt = Directory & {
  applied: boolean;
  createdUserId?: string;
  preview: Directory["preview"] & { stationId: string; applied: boolean };
};
type Entry = Pick<Trial, "stationId" | "version" | "applied" | "created"> & {
  kind: string;
  subjectId: string;
  after: Profile;
};
export type ProfileProps = EditorProps & { user?: Profile; close: () => void; created: (id: string) => void };
type Options = ProfileProps & {
  body: Input;
  dirty: boolean;
  ready: boolean;
};

function matchesPreview(result: Partial<Trial>, data: Directory, user?: Profile) {
  if (
    result.stationId !== data.stationId ||
    result.version !== data.version ||
    result.applied !== false ||
    typeof result.after?.reason !== "string" ||
    !Array.isArray(result.before?.permissions) ||
    !Array.isArray(result.after.permissions) ||
    !Array.isArray(result.after.sourceIds) ||
    !Array.isArray(result.addedPermissions) ||
    !Array.isArray(result.removedPermissions)
  )
    return false;
  if (user) return !result.created && result.userId === user.id;
  return (
    result.created === true &&
    result.before.reason === "未建档" &&
    result.before.permissions.length === 0 &&
    result.userId === `${data.stationId}-PV${data.version + 1}` &&
    !data.users.some((row) => row.id === result.userId)
  );
}

// 服务端会按目录顺序返回部门和角色，不能依赖勾选次序或姓名定位。
function matchesProfile(row: Profile | undefined, id: string, body: Input) {
  return (
    row?.id === id &&
    row.name === body.name &&
    row.enabled === body.enabled &&
    row.primaryDepartmentId === body.primaryDepartmentId &&
    Array.isArray(row.otherDepartmentIds) &&
    same(body.otherDepartmentIds, row.otherDepartmentIds) &&
    Array.isArray(row.roleIds) &&
    same(body.roleIds, row.roleIds)
  );
}

function matchesDirectory(next: Partial<Receipt> | null, stationId: string, id: string, body: Input) {
  if (
    next?.stationId !== stationId ||
    next.applied !== false ||
    typeof next.version !== "number" ||
    !Number.isSafeInteger(next.version) ||
    next.version <= body.version ||
    next.preview?.version !== next.version ||
    next.preview.stationId !== stationId ||
    next.preview.applied !== false ||
    !Array.isArray(next.preview.users) ||
    !Array.isArray(next.departments) ||
    !Array.isArray(next.roles) ||
    !Array.isArray(next.menus) ||
    !Array.isArray(next.users)
  )
    return false;
  const rows = next.users.filter((row) => row.id === id);
  return rows.length === 1 && matchesProfile(rows[0], id, body);
}

export function useProfileSave({ data, user, body, dirty, ready, save, refresh, close, created, readOnly }: Options) {
  const { role, station } = useStation();
  const { busy: saving, execute, failure } = useOperation();
  const lookup = useOperation({ readOnly: true });
  const busy = saving || lookup.busy;
  const [pendingId, setPendingId] = useState<string>();
  const unconfirmed = Boolean(pendingId);
  const editable = !readOnly && role === "operator" && station.id === data.stationId;
  const stale = body.version !== data.version;
  const path = user ? `organization/users/${encodeURIComponent(user.id)}` : "organization/users";
  const trial = usePreview<Trial>(`${path}/preview`, editable && ready && !stale ? body : null);
  const proposed = trial.data && matchesPreview(trial.data, data, user) ? trial.data : undefined;
  const locked =
    !editable || busy || unconfirmed || stale || failure?.conflict === true || trial.failure?.conflict === true;
  let previewError = trial.failure;
  if (stale && !unconfirmed) {
    previewError = { message: "本站目录已更新，请重新加载后核对档案。", conflict: true };
  } else if (!user && previewError && /组织资源不存在|请求失败（40[45]）/.test(previewError.message)) {
    previewError = { message: "当前服务不支持新增人员档案，仍可查阅和修改已有档案。", conflict: false };
  } else if (editable && ready && !stale && !trial.pending && !previewError && !proposed) {
    previewError = { message: "试算结果与本站档案或版本不符，请重新试算。", conflict: false };
  }

  let notice = dirty ? "人员档案尚未保存，请先保存或放弃修改。" : undefined;
  if (busy) notice = "正在处理人员档案，请稍候。";
  else if (unconfirmed) notice = "档案保存结果待核实，请先重读调整历史。";
  useScopeChangeNotice(notice, { navigation: true });
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    dirty || unconfirmed,
    unconfirmed
      ? `档案 ${pendingId} 可能已保存。继续将清除输入并刷新目录，请在调整历史中核对，勿重复提交。`
      : "继续将清除尚未保存的人员档案修改。",
  );

  const root = stationPath(station.id, "organization");
  async function reread(signal: AbortSignal, id: string) {
    const latest = await jsonRequest<Receipt>(role, root, signal);
    if (!matchesDirectory(latest, station.id, id, body)) {
      throw new ApiError("最新目录与本次提交不符，请核对后续调整记录。", 502);
    }
    return latest;
  }

  function finish(next: Directory, id: string) {
    save(next);
    if (!user) created(id);
    close();
    toast.success(`${body.name} 的虚构档案已${user ? "更新" : "新增"} · ${id}`, {
      description: "已核对本站档案，不影响登录与实际操作权限。",
    });
  }

  function submit() {
    if (locked || !proposed) return;
    const id = proposed.userId;
    void execute(
      async (signal) => {
        let received = false;
        try {
          const next = await jsonRequest<Receipt | null>(role, stationPath(station.id, path), signal, {
            method: user ? "PUT" : "POST",
            body,
          });
          received = true;
          if (
            next?.version !== body.version + 1 ||
            next.createdUserId !== (user ? undefined : id) ||
            !matchesDirectory(next, station.id, id, body)
          )
            throw new ApiError("保存回执与本次提交不符。", 502);
          return user ? next : await reread(signal, id);
        } catch (error) {
          if (
            !signal.aborted &&
            (received || !(error instanceof ApiError) || error.status === 408 || error.status >= 500)
          ) {
            setPendingId(id);
            throw new ApiError("未能核实保存回执或最新目录。", 502);
          }
          throw error;
        }
      },
      (next) => finish(next, id),
    );
  }

  // 回执中断时只读核对原版本的记录。不能用新版本重发同名建档请求。
  function verify() {
    if (!editable || busy || !pendingId) return;
    void lookup.execute(
      async (signal) => {
        const history = await jsonRequest<Entry[]>(role, `${root}/history`, signal);
        const entry = history.find((item) => item.version === body.version + 1);
        if (
          entry?.stationId !== station.id ||
          entry.kind !== "user" ||
          entry.applied !== false ||
          (entry.created ?? false) !== !user ||
          entry.subjectId !== pendingId ||
          !matchesProfile(entry.after, pendingId, body)
        )
          throw new ApiError("调整历史中尚未找到与本次提交相符的记录。", 502);
        return reread(signal, pendingId);
      },
      (next) => finish(next, pendingId),
    );
  }

  const requestRefresh = () => !busy && confirmDiscard(refresh);
  const error = unconfirmed ? (
    <p role="alert" className="text-destructive text-sm">
      {lookup.failure?.message ?? failure?.message} 档案 {pendingId} 可能已保存，请重读调整历史核对 V{body.version + 1}
      ，勿重复提交。
    </p>
  ) : (
    <Failure failure={failure} onRefresh={requestRefresh} />
  );
  return {
    trial: { ...trial, failure: previewError },
    proposed,
    locked,
    busy,
    unconfirmed,
    submit,
    verify,
    error,
    discardDialog,
    requestRefresh,
    requestClose: () => !busy && confirmDiscard(unconfirmed ? refresh : close),
  };
}
