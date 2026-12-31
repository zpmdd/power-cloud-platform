import { useRef, useState } from "react";

import { ArrowLeft, History, Info } from "lucide-react";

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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useOperation, useResource } from "@/hooks/use-resource";
import { ApiError, jsonRequest, localIdentity, stationPath } from "@/lib/api";
import { roles, timestamp } from "@/lib/power";

import { useDiscardChanges } from "../_components/discard-changes";
import { restoreButtonFocus } from "../_components/return-focus";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Empty, Failure, Pending } from "../_components/state";
import { RowInfo } from "../organization/list-tools";
import {
  capacity,
  capacityCell,
  fieldValue,
  moduleCountCell,
  type ProfileVersion,
  parameterDraft,
  parameterKeys,
  parseParameters,
  profileFacts,
  type SiteProfile,
  statusNames,
} from "./profile";
import styles from "./stations.module.css";
import { profileAccess, savedProfile } from "./trial-station";

function parameterFacts(entry: ProfileVersion) {
  return [
    ["电站地址", entry.address?.trim() || "未提供"],
    ["实际容量 (MW)", capacityCell(entry.actualMW)],
    ["光伏组件 (块)", moduleCountCell(entry.pvModuleCount)],
  ];
}

function ProfileHistory({ stationId }: { stationId: string }) {
  const { role } = useStation();
  const history = useResource<ProfileVersion[]>(role, stationPath(stationId, "sites/history"));
  if (!history.data) return <Pending {...history} />;
  if (history.data.some((entry) => entry.stationId !== stationId)) {
    return <Pending error="档案历史与当前站点不符，请重新读取。" reload={history.reload} />;
  }
  if (!history.data.length) return <Empty>本站暂无档案版本</Empty>;
  return (
    <ol className="min-w-0 divide-y">
      {history.data.map((entry) => (
        <li key={entry.version} className="space-y-1.5 py-3 first:pt-0 last:pb-0">
          <div className="flex flex-wrap items-center gap-2 tabular-nums">
            <span className="font-semibold text-(--series-primary)">V{entry.version}</span>
            <span>档案{statusNames[entry.status]}</span>
            <span className="text-muted-foreground text-xs">
              {entry.role === "seed" ? "初始样例" : roles[entry.role].name} · {timestamp(entry.at)}
            </span>
          </div>
          <p className="[overflow-wrap:anywhere]">
            <span className="text-muted-foreground">业主别名　</span>
            {entry.ownerAlias}
          </p>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm tabular-nums sm:grid-cols-3">
            {parameterFacts(entry).map(([label, value]) => (
              <div key={label} className="min-w-0">
                <dt className="text-muted-foreground text-xs">{label}</dt>
                <dd className="wrap-anywhere">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap">{entry.description}</p>
        </li>
      ))}
    </ol>
  );
}

export function ProfileFacts({
  profile,
  editingParameters = false,
}: {
  profile: SiteProfile;
  editingParameters?: boolean;
}) {
  const facts = [
    ["调度名称", fieldValue(profile, "dispatchName")],
    ["电站类型", fieldValue(profile, "stationType")],
    ["电站状态", fieldValue(profile, "serviceStatus")],
    ["能源类型", profile.energyType],
    ...profileFacts(profile),
    ["生产部", profile.productionDepartment ?? "未提供"],
    ["项目部", profile.project],
    ...(profile.trial && profile.projectId ? [["项目部编号", profile.projectId]] : []),
    ["业主", profile.owner || "未提供"],
    ["业主简称", fieldValue(profile, "ownerShortName")],
    ...(editingParameters ? [] : parameterFacts(profile)),
    ["核定容量 (MW)", capacityCell(profile.approvedMW)],
    ["并网容量 (MW)", capacityCell(profile.connectedMW)],
    ["开工日期", profile.constructionDate],
    ["并网日期", profile.gridDate],
    ["投产日期", profile.operationDate],
  ];
  return (
    <dl aria-label="虚构站点只读资料" className="bg-muted/50 grid grid-cols-2 gap-3 rounded-lg p-3 sm:grid-cols-3">
      {facts.map(([label, value]) => (
        <div key={label}>
          <dt className="text-muted-foreground text-xs">{label}</dt>
          <dd className="mt-1 [overflow-wrap:anywhere] tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function ProfileDialog({
  profile,
  readOnly,
  manageTrial = false,
  returnFocus,
  close,
  saved,
  refresh,
}: {
  profile: SiteProfile;
  readOnly: boolean;
  manageTrial?: boolean;
  returnFocus?: HTMLButtonElement;
  close: () => void;
  saved: (profile: SiteProfile) => void;
  refresh: () => void;
}) {
  const { role, station } = useStation();
  const [history, setHistory] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const [alias, setAlias] = useState(profile.ownerAlias);
  const [description, setDescription] = useState(profile.description);
  const [parameters, setParameters] = useState(() => parameterDraft(profile));
  const [selectedStatus, setStatus] = useState<string>(profile.status);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const { busy, failure, execute } = useOperation();
  const access = readOnly ? "read" : profileAccess(localIdentity, station.id, role, profile, manageTrial);
  const editable = access !== "read";
  const editTitle = manageTrial ? "修改与启停测试站" : "修改电站档案";
  const viewTitle = manageTrial ? "测试站档案详情" : "电站档案详情";
  const title = editable ? editTitle : viewTitle;
  const status = access === "details" ? "active" : selectedStatus;
  const switching = manageTrial && status !== profile.status;
  const action = status === "active" ? "确认恢复测试站" : "确认停用测试站";
  const canReadHistory = !profile.trial || profile.status === "active";
  const review = profile.trial ? "一站试验台" : "版本历史";
  const parsed = parameters && parseParameters(parameters);
  const parameterError = typeof parsed === "string" ? parsed : undefined;
  const body = {
    version: profile.version,
    status,
    ownerAlias: alias.trim(),
    description: description.trim(),
    ...(typeof parsed === "string" ? null : parsed),
  };
  const changed =
    status !== profile.status ||
    body.ownerAlias !== profile.ownerAlias ||
    body.description !== profile.description ||
    Boolean(parameterError) ||
    parameterKeys.some((key) => key in body && body[key] !== profile[key]);
  const valid = Boolean(body.ownerAlias && body.description);
  const canSave = editable && valid && !parameterError && changed && !busy && !failure?.conflict;
  let notice: string | undefined;
  if (busy) notice = "正在保存站点档案，请稍候。";
  else if (unconfirmed) notice = `站点档案的保存结果尚未确认，请先核对${review}。`;
  else if (editable && changed) notice = "站点档案有未保存的修改，请先保存或放弃修改。";
  useScopeChangeNotice(notice, { navigation: true });
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    Boolean(notice),
    unconfirmed
      ? `${profile.name}的保存结果尚未确认。放弃后将清除输入并重新读取，请在${review}核对。`
      : `继续操作会清除${profile.name}尚未保存的档案修改。`,
  );

  function requestClose() {
    if (!busy) confirmDiscard(failure?.conflict ? refresh : close);
  }

  async function save(signal: AbortSignal) {
    const path = manageTrial
      ? stationPath("S1", `sites/trials/${encodeURIComponent(profile.stationId)}`)
      : stationPath(profile.stationId, "sites");
    const next = await jsonRequest<SiteProfile>(role, path, signal, {
      method: "PUT",
      body,
    }).catch((error: unknown) => {
      if (profile.trial && error instanceof ApiError && (error.status === 403 || error.status === 404)) {
        throw new ApiError(`${error.message}。请重新加载站点清单。`, 409);
      }
      if (
        signal.aborted ||
        (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408)
      )
        throw error;
      return undefined;
    });
    // 卡片可以是工作台当前站以外的授权站。回执必须与打开的档案和本次提交一致。
    if (!next || !savedProfile(profile, body, next)) {
      setUnconfirmed(true);
      throw new ApiError(`未能确认本站档案的保存结果，请在${review}核对后再操作，避免重复提交。`, 409);
    }
    return next;
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) requestClose();
      }}
    >
      <DialogContent
        className={styles.dialog}
        showCloseButton={!busy}
        onOpenAutoFocus={(event) => {
          if (editable || !heading.current) return;
          event.preventDefault();
          heading.current.focus();
        }}
        onCloseAutoFocus={(event) => restoreButtonFocus(returnFocus ?? null, event)}
      >
        <DialogHeader className="pr-6">
          <DialogTitle ref={heading} tabIndex={-1} className="leading-snug wrap-anywhere">
            {history ? "电站版本历史" : title} · {profile.name}
          </DialogTitle>
          <DialogDescription>
            {manageTrial && "一站试验台 · "}
            {profile.stationId} · 装机 {capacity(profile.capacityMW)} MW · 设备 {profile.deviceCount} 台
            {!history && ` · V${profile.version}`}
            {(history || !editable) && " · 只读"}
            {editable && !history && " · 仅填虚构资料"}
          </DialogDescription>
        </DialogHeader>
        {history ? (
          <ProfileHistory stationId={profile.stationId} />
        ) : (
          <div className="min-w-0 space-y-4">
            {!editable && <ProfileFacts profile={profile} />}
            {editable ? (
              <form
                id="site-profile"
                className="space-y-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!canSave) return;
                  void execute(save, saved);
                }}
              >
                <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_10rem]">
                  <div className="space-y-2">
                    <Label htmlFor="site-alias">本站业主别名</Label>
                    <Input
                      id="site-alias"
                      value={alias}
                      required
                      maxLength={40}
                      aria-invalid={!alias.trim()}
                      disabled={busy}
                      onChange={(event) => setAlias(event.target.value)}
                    />
                  </div>
                  {access === "details" ? (
                    <div className="grid grid-rows-[auto_1fr] gap-2 text-sm">
                      <p className="leading-none font-medium">测试站状态</p>
                      <p className="self-center">已启用</p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <Label htmlFor="site-status">{manageTrial ? "测试站状态" : "档案状态"}</Label>
                      <Select value={status} onValueChange={setStatus} disabled={busy}>
                        <SelectTrigger id="site-status" className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent position="popper">
                          {Object.entries(statusNames).map(([value, name]) => (
                            <SelectItem key={value} value={value}>
                              {name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                </div>
                {access === "full" && (
                  <p className="text-muted-foreground leading-relaxed">
                    {manageTrial
                      ? "停用后所有角色均无法访问本站，档案仅在一站试验台可查。恢复后原记录仍可用。"
                      : "档案启停不改变授权、访问、月度数据、设备状态或生产业务。"}
                  </p>
                )}
                {!parameters && !profile.trial && (
                  <p className="text-muted-foreground text-sm">当前服务不支持修改电站参数。</p>
                )}
                {parameters && (
                  <fieldset disabled={busy} className="grid min-w-0 gap-3 sm:grid-cols-2">
                    <legend className="mb-1 text-sm font-medium">
                      <span className="flex items-center">
                        电站参数（选填）
                        <RowInfo label="参数填写规则" icon={<Info aria-hidden />}>
                          未登记请留空，0 表示已确认数值为零。请勿填写真实位置或实测数据。
                        </RowInfo>
                      </span>
                    </legend>
                    <div className="col-span-full space-y-2">
                      <Label htmlFor="site-address">电站地址描述</Label>
                      <Input
                        id="site-address"
                        maxLength={120}
                        value={parameters.address}
                        placeholder="地址须含“虚构”"
                        onChange={(event) => setParameters({ ...parameters, address: event.target.value })}
                      />
                    </div>
                    <div className="min-w-0 space-y-2">
                      <Label htmlFor="site-actual-mw">实际容量 (MW)</Label>
                      <Input
                        id="site-actual-mw"
                        inputMode="decimal"
                        value={parameters.actualMW}
                        placeholder="最多三位小数"
                        onChange={(event) => setParameters({ ...parameters, actualMW: event.target.value })}
                      />
                    </div>
                    <div className="min-w-0 space-y-2">
                      <Label htmlFor="site-pv-module-count">光伏组件 (块)</Label>
                      <Input
                        id="site-pv-module-count"
                        inputMode="numeric"
                        value={parameters.pvModuleCount}
                        placeholder="按块数填写整数"
                        onChange={(event) => setParameters({ ...parameters, pvModuleCount: event.target.value })}
                      />
                    </div>
                    {parameterError && (
                      <p role="alert" className="text-destructive col-span-full text-sm">
                        {parameterError}
                      </p>
                    )}
                  </fieldset>
                )}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="site-description">业务简介</Label>
                    <span className="text-muted-foreground text-xs tabular-nums">{description.length} / 500</span>
                  </div>
                  <Textarea
                    id="site-description"
                    value={description}
                    maxLength={500}
                    required
                    className="min-h-24"
                    disabled={busy}
                    aria-invalid={!description.trim()}
                    onChange={(event) => setDescription(event.target.value)}
                  />
                </div>
                {!valid && (
                  <p role="alert" className="text-destructive text-sm">
                    请填写业主别名和业务简介，不能仅含空格。
                  </p>
                )}
                <Failure failure={failure} onRefresh={requestClose} />
                {failure?.conflict && (
                  <p className="text-muted-foreground">
                    请在{review}核对最新内容。重新加载会关闭详情并清除本次未保存的修改。
                  </p>
                )}
              </form>
            ) : (
              <dl className="space-y-3">
                <div>
                  <dt className="text-muted-foreground">本站业主别名 · 档案{statusNames[profile.status]}</dt>
                  <dd className="mt-1 [overflow-wrap:anywhere]">{profile.ownerAlias}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">业务简介</dt>
                  <dd className="mt-1 leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap">
                    {profile.description}
                  </dd>
                </div>
              </dl>
            )}
            {editable && (
              <details className="border-t pt-3">
                <summary className="cursor-pointer font-medium">电站资料（只读）</summary>
                <ProfileFacts profile={profile} editingParameters={!!parameters} />
              </details>
            )}
          </div>
        )}
        <DialogFooter>
          {canReadHistory && (
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              className="sm:mr-auto"
              onClick={() => {
                setHistory(!history);
                heading.current?.focus();
              }}
            >
              {history ? <ArrowLeft /> : <History />}
              {history ? "返回档案" : "版本历史"}
            </Button>
          )}
          <Button type="button" variant="outline" disabled={busy} onClick={requestClose}>
            关闭
          </Button>
          {editable && !history && (
            <Button
              type="submit"
              form="site-profile"
              disabled={!canSave}
              variant={switching && status === "inactive" ? "destructive" : "default"}
            >
              {busy && "正在保存…"}
              {!busy && (switching ? action : "保存档案")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
      {discardDialog}
    </Dialog>
  );
}
