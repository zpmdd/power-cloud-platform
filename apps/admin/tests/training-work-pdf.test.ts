import { hasPhotoList, type PhotoDetail, uploadedOriginals } from "../src/app/dashboard/training/training-photo";
import assert from "node:assert/strict";
import test from "node:test";

test("同一条虚构培训的图片和 PDF 原件按版本合排，生成摘要单列", () => {
  const uploadedAt = "2026-11-03T09:00:00+08:00";
  const photo = {
    id: "a".repeat(32),
    name: "虚构图片.jpg",
    mime: "image/jpeg",
    version: 2,
    position: 1,
    uploadedAt,
    size: 210,
    sha256: "1".repeat(64),
  } as const;
  const item: PhotoDetail = {
    id: "virtual",
    stationId: "S1",
    date: "2026-11-02",
    project: "虚构项目组",
    title: "虚构培训",
    owner: "虚构讲师",
    attendees: 0,
    content: "虚构讲义",
    assessment: "",
    status: "planned",
    version: 4,
    updatedAt: uploadedAt,
    photoUploads: true,
    photos: [photo, { ...photo, id: "b".repeat(32), version: 4, name: "虚构图片乙.jpg" }],
    pdfs: [
      {
        ...photo,
        id: "c".repeat(32),
        name: "虚构培训记录.pdf",
        mime: "application/pdf",
        version: 3,
        size: 3220,
        sha256: "2".repeat(64),
      },
    ],
    attachments: [
      { name: "虚构进度图.svg", mime: "image/svg+xml", base64: "" },
      { name: "虚构摘要.pdf", mime: "application/pdf", base64: "" },
    ],
  };
  assert.ok(hasPhotoList(item));
  assert.deepEqual(
    uploadedOriginals(item).map((row) => row.name),
    ["虚构图片.jpg", "虚构培训记录.pdf", "虚构图片乙.jpg"],
  );
});
