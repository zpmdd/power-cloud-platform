import type { BindingEntry, Detail, ModelClass } from "../src/app/dashboard/assets/assets";
import { bindingChange, bindingReceipt, validBindingHistory } from "../src/app/dashboard/assets/class-binding";
import {
  type ClassNode,
  type ClassRevision,
  classBody,
  classReceipt,
  classText,
  sameClassName,
  trimClassText,
  validCatalog,
  validClassHistory,
  versioned,
} from "../src/app/dashboard/assets/class-catalog";
import assert from "node:assert/strict";
import test from "node:test";

const stationId = "sample-east";
const type = "逆变器";
const root: ClassNode = {
  stationId,
  type,
  id: "sample-east-MC-INV",
  name: "逆变器通用",
  parentId: null,
  custom: false,
  version: 0,
  catalogVersion: 0,
};
const child = { ...root, id: `${root.id}-A`, name: "甲型（虚构）", parentId: root.id };
const second = { ...child, id: `${root.id}-B`, name: "乙型（虚构）" };
const preset = [root, child, second];
const legacy = preset.map(({ id, name, parentId, type }) => ({ id, name, parentId, type }));
const group: ClassNode = {
  ...child,
  id: "sample-east-MC-C-sample",
  name: "虚构组 A",
  custom: true,
  version: 1,
  catalogVersion: 1,
};
const renamed = { ...group, name: "虚构组 B", version: 2, catalogVersion: 3 };
const reason = "核对虚构分组";
const first: ClassRevision = {
  ...group,
  previousName: null,
  reason,
  at: "2026-03-01T08:01:02+08:00",
  role: "operator",
};
const latest = { ...first, ...renamed, previousName: group.name };
const device = { stationId, type, id: "sample-east-device", binding: { version: 1, modelClassId: child.id } };

test("目录对照全站类型，接受无标志旧版、有标志新版及任意节点次序", () => {
  const other = { ...root, type: "箱变", id: "sample-east-MC-box", name: "箱变通用" };
  const both = [
    ...preset,
    other,
    { ...child, id: `${other.id}-A`, type: other.type, parentId: other.id },
    { ...second, id: `${other.id}-B`, type: other.type, parentId: other.id },
  ];
  assert.ok(validCatalog(legacy, stationId, [root]));
  assert.equal(versioned(legacy), false);
  assert.ok(validCatalog(preset, stationId, [root]));
  assert.ok(versioned(preset));
  assert.ok(validCatalog(both, stationId, [root, other]));
  assert.ok(!validCatalog(preset, stationId, [root, other]));
  assert.ok(validCatalog([group, ...preset.map((item) => ({ ...item, catalogVersion: 1 }))], stationId, [root]));
});

test("部分能力标志、缺失预置、错站、目录版不符、错父级、重名或重复编号均拒绝", () => {
  const bad: ModelClass[][] = [
    [],
    preset.slice(1),
    preset.slice(0, 2),
    [...preset, child],
    [...legacy.slice(0, 2), second],
    [...legacy.slice(0, 2), { ...legacy[2], stationId }],
    [...preset, group],
    preset.map((item) => ({ ...item, catalogVersion: 1 })),
  ];
  for (const patch of [
    { id: child.id },
    { id: "sample-west-MC-box" },
    { stationId: "sample-west" },
    { parentId: child.id },
    { parentId: null },
    { name: child.name },
    { name: " " },
    { type: "箱变" },
    { catalogVersion: 1 },
    { version: 1 },
    { custom: true },
  ]) {
    bad.push([root, child, { ...second, ...patch }]);
  }
  for (const rows of bad) assert.equal(validCatalog(rows, stationId, [root]), false);
});

test("分组文字按字符数核对，同类名称兼容全角和大小写，不限制其他设备类型", () => {
  assert.ok(classText("🌿".repeat(40), 40));
  assert.ok(!classText("🌿".repeat(41), 40));
  assert.ok(!classText("虚".repeat(201), 200));
  assert.equal(trimClassText("　虚构分组\n "), "虚构分组");
  assert.ok(!classText(trimClassText("\ufeff虚构分组"), 40));
  for (const value of ["", " ", "\u0301", "虚\u200b构", "虚\n构"]) assert.ok(!classText(value, 40));
  assert.equal(sameClassName([group], type, "虚构组 ａ"), group);
  assert.equal(sameClassName([group], "箱变", group.name), undefined);
  assert.equal(sameClassName([group], type, group.name, group.id), undefined);
});

test("新增与改名的请求字段分开，回执必须对应本站、原父级和下一版本", () => {
  const create = { parent: root, name: group.name, reason };
  assert.deepEqual(classBody(create), { parentId: root.id, catalogVersion: 0, name: group.name, reason });
  assert.ok(classReceipt(group, preset, create));
  assert.ok(!classReceipt(null, preset, create));
  for (const patch of [
    { custom: false },
    { name: "另一虚构组" },
    { id: child.id },
    { type: "箱变" },
    { parentId: child.id },
    { stationId: "sample-west" },
    { version: 2 },
    { catalogVersion: 2 },
  ]) {
    assert.ok(!classReceipt({ ...group, ...patch }, preset, create));
  }
  const edit = {
    parent: { ...root, catalogVersion: 2 },
    original: { ...group, catalogVersion: 2 },
    name: renamed.name,
    reason,
  };
  assert.deepEqual(classBody(edit), { version: 1, catalogVersion: 2, name: renamed.name, reason });
  assert.ok(classReceipt(renamed, [...preset, group], edit));
  assert.ok(!classReceipt({ ...renamed, id: child.id }, [...preset, group], edit));
});

test("分组版本连续，目录版允许其他组穿插，旧名与每次改名时的前一版相符", () => {
  assert.ok(validClassHistory([latest, first], { ...renamed, catalogVersion: 6 }));
  for (const rows of [
    [],
    [null, first],
    [latest],
    [first, latest],
    [latest, latest],
    [{ ...latest, previousName: "错名" }, first],
    [latest, { ...first, stationId: "sample-west" }],
    [latest, { ...first, id: root.id }],
    [latest, { ...first, catalogVersion: 3 }],
    [latest, { ...first, previousName: child.name }],
    [latest, { ...first, at: "" }],
  ])
    assert.ok(!validClassHistory(rows, renamed));
});

test("旧服务绑定仅三字段，新版目录零版本也须提交，不能选择错类或当前节点", () => {
  const body = { version: 1, modelClassId: root.id, reason };
  assert.deepEqual(bindingChange(legacy, device, root.id, reason), body);
  assert.deepEqual(bindingChange(preset, device, root.id, ` ${reason} `), { ...body, catalogVersion: 0 });
  assert.deepEqual(bindingChange([{ ...child, catalogVersion: 1 }, group], device, group.id, reason), {
    ...body,
    modelClassId: group.id,
    catalogVersion: 1,
  });
  assert.equal(bindingChange(preset, device, child.id, reason), undefined);
  assert.equal(bindingChange([{ ...root, type: "箱变" }, child], device, root.id, reason), undefined);
  assert.equal(bindingChange([root, group], device, group.id, reason), undefined);
  assert.equal(bindingChange(preset, { ...device, stationId: "sample-west" }, root.id, reason), undefined);
});

test("设备归属核对原位置与锁、设备和绑定版本，历史按稳定编号验证", () => {
  const before = {
    ...device,
    position: { x: 0.12, y: 0.67 },
    marked: true,
    locked: true,
    version: 4,
    model: "虚构甲型",
    areaId: "sample-area",
  } as Detail;
  const target = { modelClassId: group.id, version: 1 };
  const after = { ...before, binding: { ...target, version: 2 } };
  assert.ok(bindingReceipt(after, before, target));
  for (const patch of [
    { id: "other" },
    { stationId: "sample-west" },
    { locked: false },
    { version: 5 },
    { position: null },
    { binding: target },
    { binding: { ...target, modelClassId: child.id, version: 2 } },
  ])
    assert.ok(!bindingReceipt({ ...after, ...patch }, before, target));
  const entry: BindingEntry = {
    ...after.binding,
    deviceId: device.id,
    beforeModelClassId: child.id,
    at: first.at,
    role: "operator",
    reason,
  };
  const classes = [...preset, renamed];
  assert.ok(validBindingHistory([], device, classes));
  assert.ok(validBindingHistory([entry], after, classes));
  for (const rows of [
    [],
    [null],
    [{ ...entry, deviceId: "other" }],
    [{ ...entry, version: 3 }],
    [{ ...entry, modelClassId: child.id }],
    [{ ...entry, beforeModelClassId: "missing" }],
  ])
    assert.ok(!validBindingHistory(rows, after, classes));
});
