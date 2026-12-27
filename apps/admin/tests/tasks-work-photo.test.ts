import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { recordedPhotos, recordForSubmit } from "../src/app/dashboard/tasks/_components/inspection-record";
import { latestPhotos } from "../src/app/dashboard/tasks/_components/photo-checks";
import { ReviewPhoto } from "../src/app/dashboard/tasks/_components/photo-gallery";
import { linkedPhotoRecord, WorkRecordWindow } from "../src/app/dashboard/tasks/_components/photo-record";
import type { InspectionObject, PhotoRef, Task } from "../src/lib/power";
import assert from "node:assert/strict";
import test from "node:test";

test("巡检照片保留整图等比预览，适应整图位于缩放和旋转之间", () => {
  const html = renderToStaticMarkup(
    createElement(ReviewPhoto, { src: "/demo-inspection.png", name: "虚构巡检照片", failed: () => undefined }),
  );
  assert.match(html, /object-contain/);
  assert.match(html, /100%/);
  assert.deepEqual(
    Array.from(html.matchAll(/aria-label="([^"]+)"/g), (match) => match[1]),
    ["缩小", "放大", "适应整图", "逆时针旋转", "顺时针旋转"],
  );
  assert.equal(html.match(/type="button"/g)?.length, 5);
});

const itemId = "demo-item";
const station = { id: "demo", name: "虚构示例电站" };

function sampleTask(inspectionObject: InspectionObject): Task {
  const photo: PhotoRef = { id: "demo-photo", name: "虚构附件.png", mime: "image/png", size: 160 };
  const current = [{ itemId, value: "第二轮示例" }];
  return {
    id: "demo-task",
    stationId: station.id,
    planId: "demo-plan",
    title: "虚构巡检",
    version: 4,
    status: "submitted",
    result: "虚构补充记录",
    photos: [{ ...photo }],
    inspectionItems: [
      {
        id: itemId,
        inspectionObject,
        standardId: "demo-standard",
        standardVersion: 1,
        standardName: "虚构标准",
        target: "虚构样本",
        name: "样本颜色",
        standard: "虚构颜色",
        method: "示例",
        inputType: "text",
        options: [],
        example: "灰",
      },
    ],
    answers: current,
    history: [
      { action: "assign", role: "operator", at: "2027-03-04T08:00:00+08:00", note: "" },
      {
        action: "submit",
        role: "operator",
        at: "2027-03-04T08:30:00+08:00",
        note: "虚构初次记录",
        photos: [{ ...photo, id: "demo-other" }, photo],
        inspectionRecord: recordForSubmit("2027-03-04T08:10", "2027-03-04T08:20", [null, itemId]),
        answers: [{ itemId, value: "第一轮示例" }],
      },
      { action: "return", role: "reviewer", at: "2027-03-04T08:45:00+08:00", note: "虚构补充说明" },
      {
        action: "submit",
        role: "operator",
        at: "2027-03-04T09:30:00+08:00",
        note: "虚构补充记录",
        photos: [{ ...photo }],
        inspectionRecord: recordForSubmit("2027-03-04T09:10", "2027-03-04T09:20", [null]),
        answers: current,
      },
    ],
  };
}

test("同图多次填报时，默认收起的工作记录与图外明细对应所选提交", () => {
  const task = sampleTask({ kind: "area", name: "虚构示例区" });
  const render = (photo: PhotoRef) =>
    renderToStaticMarkup(
      createElement(ReviewPhoto, {
        src: "/demo-inspection.png",
        name: photo.name,
        failed: () => undefined,
        source: { task, photo, station },
      }),
    );
  const original = render(recordedPhotos(task.history[1], itemId)[0]);
  const windowId = original.match(/<section id="([^"]+)" hidden="" aria-label="工作记录"/)?.[1];
  assert.ok(windowId && original.includes(`aria-controls="${windowId}"`));
  assert.match(original, /aria-expanded="false".*显示工作记录/);
  assert.match(original, /来自填报记录 · V2.*当前电站 虚构示例电站.*提交时间.*08:30:00.*归属区域 虚构示例区/);
  assert.match(original, /关联填报记录 · V2.*提交时间.*08:30:00.*实际执行.*08:10:00 至 2027-03-04 08:20:00/);
  assert.match(original, /样本颜色.*第一轮示例.*虚构初次记录/);
  const latest = render(latestPhotos(task)[0]);
  assert.match(
    latest,
    /关联填报记录 · V4.*提交时间.*09:30:00.*实际执行.*09:10:00 至 2027-03-04 09:20:00.*虚构补充记录/,
  );
  assert.match(latest, /来自填报记录 · V4.*提交时间.*09:30:00/);
  assert.doesNotMatch(latest, /巡视项目|第一轮示例|第二轮示例|归属区域|关联设备/);
});

test("展开工作记录只呈现关联设备和提交信息，保留原图说明", () => {
  const task = sampleTask({ kind: "device", id: "demo-meter", name: "虚构设备甲" });
  const record = linkedPhotoRecord(task, recordedPhotos(task.history[1], itemId)[0], station);
  assert.ok(record);
  const html = renderToStaticMarkup(createElement(WorkRecordWindow, { record, id: "demo-record", open: true }));
  assert.match(html, /工作记录.*来自填报记录 · V2.*提交时间.*08:30:00.*关联设备 虚构设备甲.*不写入原图或下载文件/);
  assert.doesNotMatch(html, /hidden=|归属区域|拍摄时间|拍摄地点/);
});
