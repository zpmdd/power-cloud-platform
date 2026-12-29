import { useLayoutEffect, useState } from "react";

import { useOperation, useResource } from "@/hooks/use-resource";
import { ApiError, jsonRequest, stationPath } from "@/lib/api";

import { useStation } from "../_components/scope";
import { same } from "./organization";
import {
  type DraftScope,
  matchesSelection,
  readStationDraft,
  type StationDraft,
  type StationDraftInput,
  stationDraftInput,
  stationReceipt,
  verifiedReadback,
} from "./station-draft";

export type StationEditState = "clean" | "editing" | "saving" | "unverified" | "review";
export type StationGuard = {
  report: (state: StationEditState) => void;
  leave: (proceed: () => void) => void;
};

type Review = {
  input: StationDraftInput;
  receipt?: StationDraft;
  message: string;
  checked?: boolean;
  latest?: StationDraft;
};

function rejection(error: unknown) {
  if (error instanceof ApiError) {
    if (error.status === 409) return "目录、候选范围或草案版本已变化。已保留本次拟选，请先重读核对。";
    if (error.status === 400) return "草案字段不符合要求或没有变化，请先重读核对。";
    if ([403, 404, 405].includes(error.status)) return "当前服务或部门未提供保存，请先重读核对。";
  }
  return "保存结果待核对。未取得有效回执，请重读核对，勿重复提交。";
}

export function useStationDraft(
  scope: DraftScope,
  supported: boolean,
  complete: boolean,
  readOnly: boolean,
  { report, leave }: StationGuard,
) {
  const { role } = useStation();
  const path = stationPath(scope.stationId, `organization/station-drafts/${encodeURIComponent(scope.departmentId)}`);
  const request = useResource<unknown>(role, supported && complete ? path : null, String(scope.organizationVersion));
  const { busy, execute } = useOperation();
  const [edit, setEdit] = useState<string[] | undefined>(undefined);
  const [review, setReview] = useState<Review | undefined>(undefined);
  const [message, setMessage] = useState("");
  const base = readStationDraft(request.data, scope);
  const current = review?.latest ?? base;
  const stored = base?.draft?.stationIds ?? [];
  const selected = edit ?? stored;
  const dirty = !same(selected, stored);
  const editable = !readOnly && !busy && !review && (!supported || (role === "operator" && !!base && !base.partial));
  const input = editable && base ? stationDraftInput(base, selected) : undefined;
  let state: StationEditState = dirty ? "editing" : "clean";
  if (review) state = review.checked ? "review" : "unverified";
  if (busy) state = "saving";
  useLayoutEffect(() => report(state), [report, state]);
  useLayoutEffect(() => () => report("clean"), [report]);

  let pending = "";
  if (supported && !base) {
    if (!complete) pending = "当前目录或候选站资料不全，请刷新目录后核对。";
    else if (request.errorStatus === 404 || request.errorStatus === 405) pending = "当前服务或部门未提供电站草案。";
    else if (request.error) pending = "部门电站草案读取失败，请重读核对。";
    else if (request.data !== undefined) pending = "部门、站点、版本或候选范围未能核对，请刷新目录。";
    else pending = "正在读取本部门的电站草案…";
  }

  function change(ids: string[]) {
    if (!editable) return;
    setMessage("");
    setEdit(same(ids, stored) ? undefined : ids);
  }

  function adopt() {
    if (busy) return;
    leave(() => {
      setEdit(undefined);
      setMessage("");
      if (review?.latest) request.replace(review.latest);
      setReview(undefined);
    });
  }

  // 仅由明确确认的保存发起 PUT。待核对入口只重读，不重放上次请求。
  function submitOrCheck(previous?: Review) {
    const body = previous?.input ?? input;
    if (!base || !body || busy || readOnly || previous !== review) return;
    setMessage("");
    void execute(
      async (signal): Promise<Review> => {
        let receipt = previous?.receipt;
        if (!previous) {
          try {
            const result = await jsonRequest<unknown>(role, path, signal, { method: "PUT", body });
            receipt = stationReceipt(result, scope, body);
          } catch (error) {
            return { input: body, message: rejection(error) };
          }
          if (!receipt) return { input: body, message: "保存结果待核对。回执与预期不符，请重读核对，勿重复提交。" };
        }
        const pending: Review = {
          input: body,
          receipt,
          checked: !!previous,
          message: "保存结果待核对。重读未能确认当前版本，请重读或刷新目录核对，勿重复提交。",
        };
        try {
          const latest = readStationDraft(await jsonRequest<unknown>(role, path, signal), scope);
          if (!latest || latest.version < (receipt?.version ?? previous?.latest?.version ?? base.version))
            return pending;
          if (receipt && !verifiedReadback(receipt, latest)) return pending;
          if (
            latest.version === base.version &&
            (latest.savedAt !== base.savedAt || (base.draft && !matchesSelection(latest, base.draft)))
          )
            return pending;
          return { ...pending, latest };
        } catch {
          return pending;
        }
      },
      (result) => {
        const { latest, receipt } = result;
        if (latest && receipt) {
          request.replace(latest);
          setReview(undefined);
          setEdit(undefined);
          setMessage(
            latest.version === receipt.version
              ? `部门电站草案 V${receipt.version} 已保存并核对。`
              : `本次回执为 V${receipt.version}（已选 ${body.stationIds.length} 站），当前显示后续版本 V${latest.version}。`,
          );
        } else {
          setReview(result);
        }
      },
    );
  }

  function reload() {
    if (busy) return;
    if (review) return submitOrCheck(review);
    leave(() => {
      setMessage("");
      setEdit(undefined);
      request.reload();
    });
  }

  return {
    current,
    selected,
    stored,
    dirty,
    editable,
    input,
    busy,
    pending,
    message,
    review,
    loading: supported && complete && request.data === undefined && !request.error,
    change,
    reload,
    adopt,
    save: () => submitOrCheck(),
  };
}
