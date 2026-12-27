import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { roles } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { localTimeText } from "../defects/elapsed";
import type { KnowledgeCase } from "./case-info";
import { hasOriginal, matchesCase } from "./case-source";
import type { WorkRow } from "./work-data";

type Revision = {
  noteVersion: number;
  shareVersion: number;
  categoryVersion: number | null;
  previousNote: string | null;
  note: string;
  reason: string;
  role: "operator";
  changedAt: string;
};

export function noteReference({
  stationId,
  id,
  source,
  sourceVersion,
  version,
  shared,
  categoryVersion,
}: KnowledgeCase) {
  return { stationId, id, source, sourceVersion, version, shared, categoryVersion };
}

export type ShareNotes = ReturnType<typeof noteReference> & {
  noteVersion: number;
  note: string | null;
  revisions: Revision[];
};

export function noteTarget(rows: WorkRow[], stationId: string) {
  if (rows.length !== 1) return;
  const row = rows[0];
  if (!("source" in row) || !matchesCase(row, stationId, row.id, true)) return;
  if (!Number.isSafeInteger(row.version) || row.version < 0 || typeof row.shared !== "boolean") return;
  if (row.categoryVersion !== null && (!Number.isSafeInteger(row.categoryVersion) || row.categoryVersion < 1)) return;
  if (hasOriginal(row) || (row.source === "example" && row.sourceVersion === null)) return row;
}

export function matchesNotes(row: KnowledgeCase, data: ShareNotes) {
  const target = noteReference(row);
  return (
    !!data &&
    (Object.keys(target) as (keyof typeof target)[]).every((key) => data[key] === target[key]) &&
    Array.isArray(data.revisions) &&
    data.noteVersion === data.revisions.length &&
    data.note === (data.revisions[0]?.note ?? null) &&
    data.revisions.every(
      (entry: Revision | null, index) =>
        entry?.noteVersion === data.noteVersion - index &&
        entry.previousNote === (data.revisions[index + 1]?.note ?? null) &&
        Number.isSafeInteger(entry.shareVersion) &&
        entry.shareVersion >= 0 &&
        entry.shareVersion <= row.version &&
        typeof entry.note === "string" &&
        !!entry.note.trim() &&
        typeof entry.reason === "string" &&
        !!entry.reason.trim() &&
        entry.role === "operator" &&
        !!localTimeText(entry.changedAt),
    )
  );
}

export function useShareNotes(row: KnowledgeCase) {
  const { role, station } = useStation();
  const path =
    role === "operator" && noteTarget([row], station.id)
      ? stationPath(station.id, `knowledge/shares/${encodeURIComponent(row.id)}/notes`)
      : null;
  const { data, error, reload } = useResource<ShareNotes>(role, path, JSON.stringify(noteReference(row)));
  const current = data && matchesNotes(row, data) ? data : undefined;
  return {
    path,
    current,
    reload,
    error: data !== undefined && !current ? "案例版本与共享说明不一致，请刷新列表后重新选择。" : error,
  };
}

export function NoteHistory({ row }: { row: KnowledgeCase }) {
  const { path, current, error, reload } = useShareNotes(row);
  if (!path) return null;
  return (
    <section className="min-w-0 space-y-2 border-t pt-3 text-sm wrap-anywhere">
      <h3 className="font-semibold">共享说明 · 仅本站管理可见</h3>
      {current ? <NoteRevisions data={current} /> : <Pending error={error} reload={reload} />}
    </section>
  );
}

export function NoteRevisions({ data }: { data: ShareNotes }) {
  return (
    <>
      <p className="whitespace-pre-wrap">
        当前说明 · V{data.noteVersion} · {data.note ?? "未登记"}
      </p>
      {data.revisions.length > 0 && (
        <details>
          <summary className="cursor-pointer">说明修订记录（{data.noteVersion}）</summary>
          <ol className="divide-y text-xs">
            {data.revisions.map((entry) => (
              <li className="space-y-1 py-2" key={entry.noteVersion}>
                <p>
                  说明 V{entry.noteVersion} · 共享 V{entry.shareVersion} · {roles[entry.role].name} ·{" "}
                  {localTimeText(entry.changedAt)}
                </p>
                <p className="whitespace-pre-wrap">原文 · {entry.previousNote ?? "未登记"}</p>
                <p className="whitespace-pre-wrap">新文 · {entry.note}</p>
                <p className="whitespace-pre-wrap">变更原因 · {entry.reason}</p>
              </li>
            ))}
          </ol>
        </details>
      )}
    </>
  );
}
