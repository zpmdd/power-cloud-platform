import {
  type CatalogDevice,
  type ModelConfirmation,
  type ModelSetting,
  matchesDevice,
  validConfirmation,
} from "../_components/asset-model";
import { type Operating, sameOperating } from "./register-operating";

export type RegisterRow = {
  id: string;
  stationId: string;
  version: number;
  assetCode: string;
  commissionedAt: string | null;
  registeredAt: string | null;
  organization: string;
  note: string;
  operating?: Operating;
  modelConfirmation?: ModelConfirmation;
};

function matchesModel(value: ModelConfirmation, setting: ModelSetting) {
  return value.model === setting.model && value.type === setting.type && value.manufacturer === setting.manufacturer;
}

export function registrationBlock(row: RegisterRow, device: CatalogDevice, setting: ModelSetting) {
  if (setting.status === "conflict") return "本站型号资料冲突，请先核对设备目录。";
  if (
    setting.stationId !== row.stationId ||
    row.id !== device.id ||
    !matchesDevice(setting, device) ||
    !Number.isSafeInteger(row.version) ||
    row.version < 1
  ) {
    return "本站设备、型号或厂家资料不一致，暂不能确认。";
  }
  const last = row.modelConfirmation;
  if (
    last !== undefined &&
    (!validConfirmation(last, row.version) || !matchesModel(last, setting) || last.settingVersion > setting.version)
  )
    return "登记记录与当前设置不一致，请核对修订记录。";
  if (setting.status === "pending") return "可在设备型号中为本站启用登记。";
  if (setting.status === "disabled") return last ? "已停用，保留此前登记记录。" : "暂不能用于新的台账登记。";
  if (last?.settingVersion === setting.version) return "已按当前设置确认。";
  return null;
}

export function sameConfirmation(previous: RegisterRow, next: RegisterRow) {
  const old = previous.modelConfirmation;
  const current = next.modelConfirmation;
  if (old === undefined && current === undefined) return true;
  return (
    validConfirmation(old, previous.version) &&
    validConfirmation(current, next.version) &&
    old.model === current.model &&
    old.type === current.type &&
    old.manufacturer === current.manufacturer &&
    old.settingVersion === current.settingVersion &&
    old.registerVersion === current.registerVersion &&
    old.at === current.at &&
    old.role === current.role
  );
}

// 确认型号只产生一版台账记录，不能顺带改变原登记字段。
export function confirmationReceived(previous: RegisterRow, next: RegisterRow | null, setting: ModelSetting) {
  const saved = next?.modelConfirmation;
  return (
    !!next &&
    previous.stationId === setting.stationId &&
    setting.status === "enabled" &&
    setting.deviceIds.includes(previous.id) &&
    next.stationId === previous.stationId &&
    next.id === previous.id &&
    next.version === previous.version + 1 &&
    next.assetCode === previous.assetCode &&
    next.commissionedAt === previous.commissionedAt &&
    next.registeredAt === previous.registeredAt &&
    next.organization === previous.organization &&
    next.note === previous.note &&
    sameOperating(previous.operating, next.operating) &&
    validConfirmation(saved, next.version) &&
    matchesModel(saved, setting) &&
    saved.registerVersion === next.version &&
    saved.settingVersion === setting.version
  );
}
