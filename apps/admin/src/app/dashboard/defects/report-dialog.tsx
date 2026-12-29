import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useOperation, useResource } from "@/hooks/use-resource";
import { ApiError, stationPath } from "@/lib/api";
import { type Device, validReading } from "@/lib/power";

import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Failure, Pending } from "../_components/state";
import {
  type Detail,
  levels,
  parseReviewType,
  queryFor,
  reportDefect,
  reportDetails,
  validReportCategories,
} from "./defects";
import { Choice, optionsFor } from "./fields";

export function ReportDialog({
  devices,
  initialDevice,
  allowDiscovery,
  refreshCatalog,
  close,
  saved,
}: {
  devices: Device[];
  initialDevice: string;
  allowDiscovery: boolean;
  refreshCatalog: () => void;
  close: () => void;
  saved: (item: Detail) => void;
}) {
  const { station, role, actorId } = useStation();
  const [deviceId, setDevice] = useState(initialDevice);
  const [categoryId, setCategory] = useState("");
  const [level, setLevel] = useState<keyof typeof levels>("general");
  const [description, setDescription] = useState("");
  const [discoveredAt, setDiscoveredAt] = useState("");
  const [discoveredBy, setDiscoveredBy] = useState("");
  const [power, setPower] = useState("");
  const [measures, setMeasures] = useState("");
  const [reviewType, setReviewType] = useState("");
  const [location, setLocation] = useState("");
  const [shutdown, setShutdown] = useState(false);
  const [loss, setLoss] = useState("");
  const [categoryError, setCategoryError] = useState("");
  const { busy, failure, execute } = useOperation();
  const path = deviceId ? stationPath(station.id, `defects/categories${queryFor({ deviceId })}`) : null;
  const versioned = useResource<unknown>(role, path && `${path}&includeVersion=1`);
  // 只有候选查询明确不支持新筛选项时才读旧接口。写入失败不降级重发。
  const legacy = versioned.errorStatus === 400 && versioned.error === "筛选项无效";
  const previous = useResource<unknown>(role, legacy ? path : null);
  const categories = legacy ? previous : versioned;
  const options = validReportCategories(categories.data, legacy) ? categories.data : undefined;
  const category = options?.find((entry) => entry.id === categoryId);
  const validLoss = loss === "" || validReading(loss);
  const details = reportDetails(discoveredBy, power, measures, reviewType);
  const invalidType = !details && parseReviewType(reviewType) === null;
  const invalidPower = !details && !invalidType;
  const canSave =
    role === "operator" &&
    !busy &&
    !failure?.conflict &&
    category !== undefined &&
    description.trim() &&
    validLoss &&
    details !== null;
  const dirty =
    deviceId !== initialDevice ||
    level !== "general" ||
    loss !== "" ||
    Boolean(
      categoryId ||
        description ||
        discoveredAt ||
        discoveredBy ||
        power ||
        measures ||
        reviewType ||
        location ||
        shutdown,
    );
  const { confirmDiscard, discardDialog } = useDiscardChanges(dirty, "关闭后将清除本次尚未提交的报缺信息。");
  const notice = busy ? "正在提交报缺，请稍候。" : "请先提交报缺或放弃本次填写。";
  useScopeChangeNotice(busy || dirty ? notice : undefined, {
    month: true,
    navigation: true,
  });

  function requestClose() {
    if (!busy) confirmDiscard(close);
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) requestClose();
      }}
    >
      <DialogContent
        className="max-h-[90dvh] grid-rows-[auto_minmax(0,1fr)_auto] overflow-y-auto sm:max-w-3xl"
        showCloseButton={!busy}
      >
        <DialogHeader>
          <DialogTitle>设备报缺</DialogTitle>
          <DialogDescription>{station.name} · 仅限虚构样例 · 系统记录报缺时间</DialogDescription>
        </DialogHeader>
        <form
          id="defect-report"
          className="min-h-0 space-y-4 overflow-y-auto overscroll-contain p-1 wrap-anywhere [&_[role=combobox]]:h-9 [&_input:not([type=checkbox])]:h-9"
          onSubmit={(event) => {
            event.preventDefault();
            if (!canSave) return;
            void execute(
              async (signal) => {
                let result: Detail | null;
                try {
                  result = await reportDefect(
                    role,
                    station.id,
                    signal,
                    {
                      deviceId,
                      categoryId,
                      ...(legacy ? {} : { categoryVersion: category.version }),
                      level,
                      shutdown,
                      description: description.trim(),
                      location: location.trim(),
                      ...details,
                      ...(allowDiscovery && discoveredAt ? { discoveredAt } : {}),
                      ...(loss === "" ? {} : { lostKwh: Number(loss) }),
                    },
                    actorId,
                  );
                } catch (error) {
                  if (error instanceof ApiError && error.status === 409) return error;
                  throw error;
                }
                if (
                  !result ||
                  result.reportReviewType !== details.reportReviewType ||
                  (details.reportReviewType &&
                    (!result.id ||
                      result.stationId !== station.id ||
                      result.deviceId !== deviceId ||
                      result.categoryId !== categoryId ||
                      result.status !== "reported" ||
                      result.version !== 1))
                ) {
                  throw new ApiError("未能核对报缺回执，请关闭后刷新列表核对，勿重复提交。", 409);
                }
                return result;
              },
              (result) => {
                if (result instanceof ApiError) {
                  setCategory("");
                  setCategoryError(result.message);
                  versioned.reload();
                  refreshCatalog();
                  return;
                }
                saved(result);
              },
            );
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="min-w-0 space-y-2">
              <Label htmlFor="report-device">所属设备</Label>
              <Choice
                id="report-device"
                label="设备"
                value={deviceId}
                required
                disabled={busy}
                options={devices.map((device) => ({
                  id: device.id,
                  name: device.name + (device.status === "warning" ? " · 告警" : ""),
                }))}
                onChange={(value) => {
                  setDevice(value);
                  setCategory("");
                  setCategoryError("");
                }}
              />
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="report-category">缺陷类别</Label>
              <Choice
                id="report-category"
                label="缺陷类别"
                value={categoryId}
                required
                disabled={busy || !options?.length}
                options={options ?? []}
                onChange={(value) => {
                  setCategory(value);
                  setCategoryError("");
                }}
              />
              {category && <p className="text-muted-foreground text-xs">示例消缺时限 {category.limitHours} 小时</p>}
              {categoryError && (
                <p role="alert" className="text-destructive text-xs">
                  {categoryError}
                </p>
              )}
              {deviceId && !options && (
                <Pending
                  error={categories.data === undefined ? categories.error : "缺陷类别或版本异常，请重新加载。"}
                  reload={versioned.reload}
                />
              )}
              {legacy && options && (
                <p role="status" className="text-muted-foreground text-xs">
                  旧服务无法核对类别版本。名称或时限有变化时，请重新选择后再报缺。
                </p>
              )}
              {options?.length === 0 && (
                <p className="text-muted-foreground text-xs">该设备暂无启用类别，可在类别管理中新增或启用。</p>
              )}
            </div>
          </div>
          {allowDiscovery && (
            <div className="space-y-2">
              <Label htmlFor="report-discovered">发现时间（选填，东八区）</Label>
              <Input
                id="report-discovered"
                type="datetime-local"
                step={1}
                value={discoveredAt}
                disabled={busy}
                onChange={(event) => setDiscoveredAt(event.target.value)}
              />
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="report-description">缺陷描述（必填）</Label>
            <Textarea
              id="report-description"
              value={description}
              required
              disabled={busy}
              maxLength={1000}
              placeholder="描述故障现象、发生条件及影响"
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="min-w-0 space-y-2">
              <Label htmlFor="report-level">缺陷等级</Label>
              <Choice
                id="report-level"
                label="缺陷等级"
                value={level}
                required
                disabled={busy}
                options={optionsFor(levels)}
                onChange={(value) => setLevel(value as keyof typeof levels)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="report-location">缺陷位置（选填）</Label>
              <Input
                id="report-location"
                value={location}
                disabled={busy}
                maxLength={1000}
                placeholder="设备区域或部件"
                onChange={(event) => setLocation(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="report-discoverer">发现人（选填）</Label>
              <Input
                id="report-discoverer"
                value={discoveredBy}
                disabled={busy}
                maxLength={224}
                autoComplete="off"
                placeholder="仅填写虚构称呼"
                onChange={(event) => setDiscoveredBy(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="report-power">影响发电功率（kW，选填）</Label>
              <Input
                id="report-power"
                inputMode="decimal"
                value={power}
                disabled={busy}
                aria-invalid={invalidPower}
                aria-describedby={invalidPower ? "report-power-error" : undefined}
                placeholder="最多三位小数，未知留空"
                onChange={(event) => setPower(event.target.value)}
              />
              {invalidPower && (
                <p id="report-power-error" role="alert" className="text-destructive text-xs">
                  请输入非负数，整数部分最多 12 位，最多三位小数。
                </p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="report-loss">损失电量（kWh）</Label>
              <Input
                id="report-loss"
                inputMode="numeric"
                value={loss}
                disabled={busy}
                aria-invalid={!validLoss}
                placeholder="未知请留空，无损失填 0"
                onChange={(event) => setLoss(event.target.value)}
              />
              {!validLoss && (
                <p role="alert" className="text-destructive text-xs">
                  请输入 0 至 1,000,000,000 的整数。
                </p>
              )}
            </div>
            <Label className="self-center sm:mt-5">
              <input
                type="checkbox"
                className="accent-primary size-4"
                checked={shutdown}
                disabled={busy}
                onChange={(event) => setShutdown(event.target.checked)}
              />
              设备已停机
            </Label>
          </div>
          <div className="space-y-2">
            <Label htmlFor="report-review-type">审核类型（原单摘录，选填）</Label>
            <Textarea
              id="report-review-type"
              rows={1}
              className="min-h-9"
              value={reviewType}
              disabled={busy}
              aria-invalid={invalidType}
              aria-describedby="report-review-type-hint"
              onChange={(event) => setReviewType(event.target.value)}
            />
            <p id="report-review-type-hint" className="text-muted-foreground text-xs">
              单行，最多 80 字。原单未注明请留空。
            </p>
            {invalidType && (
              <p role="alert" className="text-destructive text-xs">
                请核对原文，去除首尾空白后限单行 1 至 80 字。
              </p>
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="report-safety">安全措施（选填）</Label>
            <Textarea
              id="report-safety"
              value={measures}
              disabled={busy}
              maxLength={1000}
              placeholder="登记本次报缺已有的虚构记录"
              onChange={(event) => setMeasures(event.target.value)}
            />
          </div>
          <Failure failure={failure} />
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={requestClose}>
            取消
          </Button>
          <Button type="submit" form="defect-report" disabled={!canSave}>
            {busy ? "正在报缺…" : "提交报缺"}
          </Button>
        </DialogFooter>
      </DialogContent>
      {discardDialog}
    </Dialog>
  );
}
