import { canCheckTermination, verifyRetention } from "../src/app/dashboard/training/termination";
import type { Lesson, LessonEvidence } from "../src/app/dashboard/training/training-photo";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构培训按原号核对终止前资料、回执和清单留存", () => {
  const fields = {
    stationId: "fictional-station",
    id: "fictional-session",
    date: "2027-03-08",
    project: "虚构项目",
    title: "虚构培训",
    owner: "虚构小组",
    content: "虚构课程记录",
    workStatus: "processing",
    status: "evaluated",
    attendees: 3,
    assessment: "虚构评估",
    version: 2,
    updatedAt: "2027-03-08T10:00:00+08:00",
  } satisfies Lesson;
  const record = { ...fields, terminated: false, termination: null };
  assert.ok(canCheckTermination(record, fields.stationId));
  const evidence = {
    workHistory: [{ version: 1, role: "operator", workStatus: "processing", at: "2027-03-08T09:00:00+08:00" }],
    photos: [],
    pdfs: [],
  } satisfies Pick<LessonEvidence, "workHistory" | "photos" | "pdfs">;
  const source = { ...fields, ...evidence };
  const event = {
    stationId: fields.stationId,
    recordId: fields.id,
    beforeVersion: 2,
    version: 3,
    at: "2027-03-08T12:00:00+08:00",
    reason: "虚构安排调整",
    role: "operator",
  } as const;
  const row = { ...fields, version: 3, updatedAt: event.at, terminated: true, termination: event };
  const receipt = {
    ...row,
    ...evidence,
    photoUploads: false,
    terminationEligible: false,
    termination: { ...event, snapshot: source },
  };
  const result = verifyRetention(source, event.reason, structuredClone(receipt), [row], receipt);
  assert.ok(result?.confirmed);
  assert.equal(result.record.workStatus, "processing");
  assert.equal(result.record.attendees, 3);
  assert.equal(result.record.assessment, fields.assessment);
});
