import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { lessonTotals, TerminationDetails } from "../src/app/dashboard/training/records";
import {
  canAppendOriginals,
  hasPhotoList,
  type LessonEvidence,
  uploadedOriginals,
} from "../src/app/dashboard/training/training-photo";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构培训终止后保留原进度、签到人次与原件编号，按原号和版本只读展示", () => {
  const at = "2027-02-03T11:00:00+08:00";
  const uploadedAt = "2027-02-03T10:00:00+08:00";
  const photo = {
    id: "a".repeat(32),
    name: "虚构图卡.png",
    mime: "image/png",
    version: 2,
    position: 1,
    uploadedAt,
    size: 128,
    sha256: "b".repeat(64),
  } as const;
  const pdf = {
    ...photo,
    id: "c".repeat(32),
    name: "虚构讲义.pdf",
    mime: "application/pdf",
    version: 3,
    sha256: "d".repeat(64),
  } as const;
  const saved = {
    stationId: "fictional-station",
    id: "fictional-lesson",
    date: "2027-02-03",
    project: "虚构项目",
    title: "虚构图卡课",
    owner: "虚构小组",
    content: "虚构内容",
    attendees: 4,
    assessment: "虚构评估",
    status: "evaluated",
    workStatus: "processing",
    workHistory: [{ version: 1, workStatus: "processing", role: "operator", at: "2027-02-03T09:00:00+08:00" }],
    photos: [photo],
    pdfs: [pdf],
    version: 3,
    updatedAt: uploadedAt,
  } satisfies LessonEvidence;
  const item: LessonEvidence = {
    ...saved,
    version: 4,
    updatedAt: at,
    terminated: true,
    termination: {
      stationId: saved.stationId,
      recordId: saved.id,
      beforeVersion: saved.version,
      version: 4,
      role: "operator",
      at,
      reason: "虚构课程合并",
      snapshot: saved,
    },
    photoUploads: false,
  };
  assert.deepEqual(lessonTotals([item]), { attendees: 4, attendedCount: 1, completedCount: 0, terminatedCount: 1 });
  assert.ok(hasPhotoList(item));
  assert.equal(canAppendOriginals(item), false);
  assert.deepEqual(
    uploadedOriginals(item).map((row) => [row.id, row.version]),
    [
      [photo.id, 2],
      [pdf.id, 3],
    ],
  );
  const html = renderToStaticMarkup(createElement(TerminationDetails, { item }));
  for (const text of ["已终止后续填报 · 只读", "终止前 V3 → 终止版 V4", "虚构课程合并", "图片 1 张、PDF 1 份"])
    assert.ok(html.includes(text));
});
