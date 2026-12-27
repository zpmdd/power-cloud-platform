import { filterDevices, newDeviceFields, withCatalog } from "../src/app/dashboard/devices/register-rows";
import { queryFor } from "../src/app/dashboard/terminals/terminal";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构设备按厂家、类型和告警筛选，复制只带入新增表单的可复用资料", () => {
  const source = {
    stationId: "sample",
    id: "device-1",
    name: "虚构设备甲",
    model: "样例型号",
    type: "主变",
    status: "normal" as const,
  };
  const rows = withCatalog(
    source.stationId,
    [source, { ...source, id: "device-2", name: "虚构设备乙", type: "箱变" }],
    [{ ...source, manufacturer: "虚构厂家", bayCode: "sample-bay" }],
    [{ id: source.id, stationId: source.stationId, model: source.model, value: 20, unit: "MVA" }],
  );
  const visible = filterDevices(rows, { type: "主变", status: "normal", query: "厂家" });
  assert.deepEqual(
    visible.map((row) => row.id),
    [source.id],
  );
  assert.equal(visible[0].bayCode, "sample-bay");
  assert.deepEqual(newDeviceFields({ ...visible[0], organization: "虚构单位" }), {
    设备名称: source.name,
    设备类型: source.type,
    设备型号: source.model,
    厂家: "虚构厂家",
    "额定容量/数量": "20 MVA",
    运维单位: "虚构单位",
    设备间隔编码: "",
    内部资产编号: "",
  });
});

test("虚构终端按完整文本编号、名称、状态和任务类型联合搜索", () => {
  const query = queryFor({
    code: " 00001234567890123456 ",
    name: "虚构终端甲",
    status: "enabled",
    taskType: "inspection",
  });
  assert.deepEqual(Object.fromEntries(new URLSearchParams(query)), {
    code: "00001234567890123456",
    name: "虚构终端甲",
    status: "enabled",
    taskType: "inspection",
  });
});
