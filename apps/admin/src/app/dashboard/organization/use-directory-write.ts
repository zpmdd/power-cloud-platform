import { useState } from "react";

import { useOperation } from "@/hooks/use-resource";
import { ApiError, jsonRequest, stationPath } from "@/lib/api";

import { useStation } from "../_components/scope";
import type { Directory, DirectoryReceipt } from "./organization";

/** 角色和草案共用站内版本。回执无法核对时保留原输入，先让操作者查证，禁止重复保存。 */
export function useDirectoryWrite(data: Directory) {
  const { station, role } = useStation();
  const { busy, execute, failure } = useOperation();
  const [unverified, setUnverified] = useState<number | null>(null);
  const locked = role !== "operator" || busy || !!failure?.conflict || Boolean(unverified);

  function write(
    resource: string,
    fields: Record<string, unknown>,
    matches: (receipt: DirectoryReceipt) => boolean,
    done: (receipt: DirectoryReceipt) => void,
  ) {
    if (locked || data.stationId !== station.id) return;
    const creatingRole = resource === "roles";
    if (creatingRole && (data.roleCreation !== true || data.fictional !== true)) return;
    const expected = data.version + 1;
    void execute(async (signal) => {
      try {
        const receipt = await jsonRequest<DirectoryReceipt | null>(
          role,
          stationPath(station.id, `organization/${resource}`),
          signal,
          {
            method: creatingRole ? "POST" : "PUT",
            body: { ...fields, version: data.version },
          },
        );
        if (
          receipt?.stationId !== station.id ||
          receipt.applied !== false ||
          receipt.version !== expected ||
          !receipt.preview ||
          receipt.preview.version !== expected ||
          !Array.isArray(receipt.roles) ||
          !Array.isArray(receipt.users) ||
          !Array.isArray(receipt.departments) ||
          !matches(receipt)
        )
          throw new Error("组织目录回执不一致");
        return receipt;
      } catch (error) {
        const rejected = error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408;
        if (!rejected && !signal.aborted) setUnverified(expected);
        throw error;
      }
    }, done);
  }

  return {
    busy,
    locked,
    write,
    unverified,
    failure: unverified
      ? {
          message: `保存结果未确认。请重读目录，核对调整历史 V${unverified} 的操作类型和内容，不要重复提交。`,
          conflict: true,
        }
      : failure,
  };
}
