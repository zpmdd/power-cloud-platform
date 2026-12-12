import {
  photoReceiptMatches,
  repeatedPhotoNames,
  submissionPhotosMatch,
  validPhotoGroup,
} from "../src/app/dashboard/tasks/_components/photo-checks";
import { taskIssue } from "../src/app/dashboard/tasks/_components/task-history";
import type { PhotoRef, Task } from "../src/lib/power";
import assert from "node:assert/strict";
import test from "node:test";

const red: PhotoRef = { id: "red", name: "虚构样例.png", mime: "image/png", size: 4 };
const green = { ...red, id: "green" };
const blue = { ...red, id: "blue" };
const previous = [{ photos: [red, green, blue] }, {}, { photos: [red, blue] }];
const fresh = { name: "新选样例.png", dataUrl: "data:image/png;base64,AQIDBA==", size: 4 };
const receipt = { ...red, id: "fresh", name: fresh.name };

test("仅有顶层照片的旧单移除后重新选图，回执不得复用原编号", () => {
  const old = { ...receipt, id: "old" };
  const entry = { at: "2027-01-01T08:00:00+08:00", role: "operator", action: "submit", note: "虚构填报" } as const;
  const before = { photos: [old], history: [entry] };
  const response = (photos: PhotoRef[]) => ({ photos, history: [entry, { ...entry, photos }] });
  assert.equal(submissionPhotosMatch([fresh], before, response([old])), false);
  assert.equal(submissionPhotosMatch([fresh], before, response([receipt])), true);
  assert.equal(submissionPhotosMatch([old], before, response([old])), true);
  assert.equal(submissionPhotosMatch([], before, response([])), true);
});

test("重名按显示空白判定，保留各自原名", () => {
  const first = { name: "虚构 样例.png" };
  const second = { name: "虚构  样例.png" };
  assert.equal(repeatedPhotoNames([first, second]), true);
  assert.equal(second.name, "虚构  样例.png");
  assert.equal(repeatedPhotoNames([red, green, blue]), true);
  assert.equal(repeatedPhotoNames([first, red]), false);
  assert.equal(repeatedPhotoNames([green]), false);
});

test("允许跨轮沿用旧图，同轮不能重复编号或缺失资料", () => {
  assert.equal(validPhotoGroup([red, green, blue]), true);
  assert.equal(validPhotoGroup([red, fresh]), true);
  assert.equal(validPhotoGroup([red, red]), false);
  assert.equal(validPhotoGroup([red, { ...blue, size: 0 }]), false);
  assert.equal(validPhotoGroup([{ ...red, id: "" }]), false);
  assert.equal(validPhotoGroup([red, green, blue, fresh]), false);
});

test("巡检重提逐位核对沿用编号和最近一次填报的附图", () => {
  const kept = [red, blue];
  assert.equal(photoReceiptMatches(kept, kept, previous, kept), true);
  for (const wrong of [
    [blue, red],
    [green, blue],
    [red, red],
    [red],
    [red, { ...blue, size: 3 }],
    [red, { ...blue, name: "另一张.png" }],
  ]) {
    assert.equal(photoReceiptMatches(kept, wrong, previous, kept), false);
    assert.equal(photoReceiptMatches(kept, kept, previous, wrong), false);
    assert.equal(photoReceiptMatches(kept, wrong, previous, wrong), false);
  }
});

test("新图检查文件名、格式、解码长度和编号，拒绝旧图混入", () => {
  assert.equal(photoReceiptMatches([red, fresh], [red, receipt], previous, [red, receipt]), true);
  assert.equal(photoReceiptMatches([fresh], [receipt], previous), true);
  for (const patch of [
    { name: "虚构样例.png" },
    { mime: "image/jpeg" as const },
    { size: 3 },
    { id: green.id },
    { id: "" },
  ]) {
    assert.equal(photoReceiptMatches([fresh], [{ ...receipt, ...patch }], previous), false);
  }
  assert.equal(photoReceiptMatches([fresh], [receipt], previous, [{ ...receipt, id: "other" }]), false);
  assert.equal(photoReceiptMatches([fresh, fresh], [receipt, receipt], previous), false);
});

test("空图片和旧版无附图字段可以分辨，显式矛盾不能通过", () => {
  assert.equal(photoReceiptMatches([], undefined, []), true);
  assert.equal(photoReceiptMatches([], [], previous, []), true);
  assert.equal(photoReceiptMatches([blue], [blue], previous), true);
  assert.equal(photoReceiptMatches([blue], undefined, previous, [blue]), false);
  assert.equal(photoReceiptMatches([blue], [blue], previous, []), false);
  assert.equal(photoReceiptMatches([], [], previous, [green]), false);
  assert.equal(photoReceiptMatches([], null, previous), false);
  assert.equal(validPhotoGroup([null]), false);
});

test("已读取的巡检单在照片引用冲突时不能继续送审，旧版单处引用仍可查", () => {
  const at = "2027-02-04T10:11:00+08:00";
  const task: Task = {
    id: "demo",
    stationId: "S1",
    planId: "demo-plan",
    version: 2,
    title: "虚构巡检",
    status: "submitted",
    result: "虚构结果",
    history: [
      { at, action: "assign", role: "operator", note: "虚构派单" },
      { at, action: "submit", role: "operator", note: "虚构结果", photos: [red, blue] },
    ],
  };
  assert.equal(taskIssue(task), undefined);
  assert.equal(taskIssue({ ...task, photos: [red, blue] }), undefined);
  for (const photos of [[blue, red], [red, green], [red, red], []]) {
    assert.equal(taskIssue({ ...task, photos })?.photosIncomplete, true);
  }
});
