import { isSnapshot } from "@/lib/api";

import { snapshotDigest } from "../checklists/review";
import { sameValue } from "../production/task-items";
import {
  hasPhotoList,
  type Lesson,
  type LessonDetail,
  type LessonEvidence,
  matchesLesson,
  terminationSnapshot,
  validTermination,
} from "./training-photo";

export type Originals = LessonDetail & { terminationEligible?: boolean; sourceDigest?: string };
export type TerminationReceipt = LessonEvidence & { terminationEligible: boolean };
type Source = NonNullable<ReturnType<typeof terminationSnapshot>>;
export type CheckedSource = { source: Source; sourceDigest: string };

// 清单只能选择核对对象。办理依据只取本场最新的完整原件详情。
export function canCheckTermination(record: Lesson, stationId: string) {
  return (
    record.stationId === stationId &&
    typeof record.id === "string" &&
    !!record.id.trim() &&
    record.workStatus === "processing" &&
    record.terminated === false &&
    validTermination(record) &&
    Number.isSafeInteger(record.version) &&
    record.version > 0 &&
    Number.isFinite(Date.parse(record.updatedAt))
  );
}

export async function checkedSource(record: Lesson, detail: Originals): Promise<CheckedSource | null> {
  if (
    !matchesLesson(detail, record) ||
    detail.version !== record.version ||
    detail.updatedAt !== record.updatedAt ||
    detail.terminationEligible !== true ||
    !isSnapshot(detail.sourceDigest) ||
    !hasPhotoList(detail) ||
    !detail.photoUploads ||
    !Array.isArray(detail.pdfs) ||
    !Array.isArray(detail.workHistory) ||
    detail.workHistory.length !== 1
  )
    return null;
  const step = detail.workHistory[0];
  if (
    step?.workStatus !== "processing" ||
    step.role !== "operator" ||
    !Number.isSafeInteger(step.version) ||
    step.version < 1 ||
    step.version > record.version ||
    !Number.isFinite(Date.parse(step.at)) ||
    (step.version === record.version && step.at !== record.updatedAt)
  )
    return null;
  const { terminated: _terminated, termination: _termination, ...fields } = record;
  const source: Source = { ...fields, workHistory: detail.workHistory, photos: detail.photos, pdfs: detail.pdfs };
  if ((await snapshotDigest(source)) !== detail.sourceDigest) return null;
  return { source, sourceDigest: detail.sourceDigest };
}

// 详情比回执多即时生成件，清单的终止凭据不附快照。三者按同一个原号和版本核对。
export function verifyRetention(
  source: Source,
  reason: string,
  history: LessonEvidence & { terminationEligible?: boolean },
  records: Lesson[],
  receipt?: TerminationReceipt,
) {
  const event = history.termination;
  if (!event || event.reason !== reason || !sameValue(terminationSnapshot(history), source)) return;
  const { snapshot: _snapshot, ...summary } = event;
  const { photos, pdfs, workHistory, ...fields } = source;
  const retained = { ...fields, version: source.version + 1, updatedAt: event.at, terminated: true };
  const rows = records.filter((row) => row.id === source.id);
  if (
    rows.length !== 1 ||
    !sameValue(rows[0], { ...retained, termination: summary }) ||
    !sameValue(history, {
      ...retained,
      termination: event,
      photos,
      pdfs,
      workHistory,
      photoUploads: false,
      terminationEligible: false,
    })
  )
    return;
  return { record: rows[0], confirmed: sameValue(receipt, history) };
}
