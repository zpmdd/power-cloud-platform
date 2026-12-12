import type { BindingEntry, Detail, ModelClass } from "../src/app/dashboard/assets/assets";
import { bindingChange, bindingReceipt, validBindingHistory } from "../src/app/dashboard/assets/class-binding";
import {
  type ClassNode,
  type ClassRevision,
  classBody,
  classLabels,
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

test("同类名称视觉重合时保留原文并显示完整编号，其他类型及普通名称保持简短", () => {
  const single = { ...group, name: "虚构 空白组", catalogVersion: 3 };
  const repeated = { ...single, name: "虚构  空白组", id: "sample-east-MC-C-second" };
  const wide = { ...single, name: "虚构　　空白组", id: "sample-east-MC-C-wide" };
  const other = { ...single, type: "箱变", id: "sample-east-MC-C-other" };
  const display = classLabels([single, repeated, wide, other, ...preset]);
  for (const row of [single, repeated, wide]) assert.equal(display(row), `${row.name} · ${row.id}`);
  assert.equal(display(other), other.name);
  assert.equal(display(root), root.name);
  assert.equal(repeated.name, "虚构  空白组");
  assert.equal(sameClassName([single], type, repeated.name), undefined);
  const catalog = [
    ...preset.map((node) => ({ ...node, catalogVersion: 2 })),
    { ...single, catalogVersion: 2 },
    { ...repeated, catalogVersion: 2 },
  ];
  assert.ok(validCatalog(catalog, stationId, [root]));
  const bound = { ...device, binding: { modelClassId: single.id, version: 2 } };
  assert.deepEqual(bindingChange(catalog, bound, repeated.id, reason), {
    modelClassId: repeated.id,
    reason,
    version: 2,
    catalogVersion: 2,
  });
  const afterRename = classLabels([single, { ...repeated, name: "虚构新名称" }]);
  assert.equal(afterRename(single), single.name);
});

const before: Detail = {
  ...device,
  name: "虚构逆变器",
  status: "warning",
  bayCode: "sample-bay",
  areaName: "虚构发电区",
  areaPath: [stationId, "sample-area"],
  manufacturer: "示例电气（虚构）",
  attachmentId: "sample-attachment",
  componentCount: 1,
  updatedAt: first.at,
  position: { x: 0.12, y: 0.67 },
  marked: true,
  locked: true,
  version: 4,
  model: "虚构甲型",
  areaId: "sample-area",
};

test("回执仅一项稳定资料错误也应留稿，两端都未提供可选间隔编码时仍兼容", () => {
  const target = { modelClassId: group.id, version: 1 };
  const after = { ...before, binding: { ...target, version: 2 } };
  const mutations: Partial<Detail>[] = [
    { status: "normal" },
    { status: undefined },
    { bayCode: "sample-other" },
    { bayCode: undefined },
    { name: "虚构另一台" },
    { type: "箱变" },
    { model: "虚构乙型" },
    { manufacturer: "另一虚构厂家" },
    { attachmentId: "other" },
    { areaId: "other" },
    { areaName: "另一个虚构区域" },
    { areaPath: ["other", before.areaId] },
    { areaPath: [stationId] },
    { componentCount: 0 },
    { updatedAt: null },
    { marked: false },
    { position: { x: 0.12, y: 0.67000001 } },
  ];
  for (const patch of mutations) assert.equal(bindingReceipt({ ...after, ...patch }, before, target), false);
  const legacy = { ...before, bayCode: undefined };
  assert.ok(bindingReceipt({ ...after, bayCode: undefined }, legacy, target));
  assert.ok(!bindingReceipt(after, legacy, target));
});

test("设备归属核对原位置与锁、设备和绑定版本，历史按稳定编号验证", () => {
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
