import { ApiError, jsonRequest } from "@/lib/api";

import {
  matchesTrial,
  sameMenus,
  type TrialChange,
  type TrialEntry,
  type TrialList,
  type TrialOrganization,
  trialRoot,
  validTrial,
} from "./account-trial-model";

async function readCurrent(
  data: TrialOrganization,
  actorId: string,
  expected: TrialEntry,
  signal: AbortSignal,
  menuPageIds?: string[],
) {
  const list = await jsonRequest<TrialList>("operator", trialRoot, signal);
  if (
    !validTrial(list, actorId, data) ||
    (menuPageIds && !sameMenus(menuPageIds, list.menuPageIds)) ||
    !matchesTrial(
      list.accounts.find((row) => row.actorId === expected.actorId),
      expected,
    )
  )
    throw new ApiError("账号、菜单、关联或组织已变化，请重新加载并核对版本历史。", 409);
  return list;
}

export async function verifyTrial(data: TrialOrganization, actorId: string, change: TrialChange, signal: AbortSignal) {
  try {
    return await readCurrent(data, actorId, change.expected, signal, change.menuPageIds);
  } catch {
    throw new ApiError("暂未读到与本次设置一致的版本。请重读核对或刷新后查看版本历史，勿重复保存。", 502);
  }
}

export async function saveTrial(
  data: TrialOrganization,
  actorId: string,
  row: TrialEntry,
  change: TrialChange,
  signal: AbortSignal,
  unconfirmed: () => void,
) {
  // 基本账号写入只携带账号版本，先核对确认差异时所见的档案和组织版本。
  await readCurrent(data, actorId, row, signal, change.menuPageIds);
  let received = false;
  try {
    const result = await jsonRequest<TrialEntry>("operator", change.path, signal, { method: "PUT", body: change.body });
    received = true;
    if (!matchesTrial(result, change.expected)) throw new ApiError("账号回执不一致。", 502);
    return await verifyTrial(data, actorId, change, signal);
  } catch (error) {
    if (signal.aborted) throw error;
    if (!received && error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408)
      throw error;
    unconfirmed();
    throw new ApiError("保存结果未确认。请重读账号及关联，勿重复保存。", 502);
  }
}
