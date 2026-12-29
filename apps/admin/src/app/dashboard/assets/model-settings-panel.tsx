import { useState } from "react";

import { History, PencilLine, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { roles, timestamp } from "@/lib/power";

import { modelStatusLabels } from "../_components/asset-model";
import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import {
  type ModelSetting,
  registeredNameText,
  type SettingsResource,
  validSettingHistory,
} from "./model-registration";
import { ModelSettingEditor } from "./model-setting-editor";

const colors = {
  enabled: "bg-(--series-secondary)/10 text-(--series-secondary)",
  disabled: "bg-amber-500/10 text-amber-800 dark:text-amber-300",
  conflict: "bg-destructive/10 text-destructive",
  pending: "bg-muted text-muted-foreground",
};

export function RegistrationLabel({ setting, settings }: { setting?: ModelSetting; settings?: SettingsResource }) {
  if (!setting) {
    const state = settings?.data !== undefined ? "待核对" : "读取中…";
    return (
      <span className="text-muted-foreground text-(length:--work-note)">{settings?.error ? "暂不可用" : state}</span>
    );
  }
  return (
    <span
      className={`inline-flex items-center rounded-md px-1.5 py-0.5 font-medium text-(length:--work-note) tabular-nums ${colors[setting.status]}`}
    >
      {modelStatusLabels[setting.status]}
      {setting.version > 0 && ` · V${setting.version}`}
    </span>
  );
}

export function SettingsUnavailable({ settings }: { settings: SettingsResource }) {
  if (!settings.error && settings.data === undefined) {
    return (
      <p role="status" className="text-muted-foreground text-(length:--work-note)">
        正在读取本站型号登记状态…
      </p>
    );
  }
  // 旧服务会把 model-settings 当成设备编号，不能据此提示当前设备已不存在。
  const unavailable =
    settings.error === "设备不存在" || settings.error === "资源不存在"
      ? "当前服务未提供型号登记设置。"
      : `本站型号登记设置暂不可用（${settings.error}）。`;
  return (
    <div
      role="alert"
      className="bg-muted/50 flex flex-wrap items-center gap-2 px-4 py-3 leading-relaxed text-(length:--work-note)"
    >
      <p className="min-w-0 flex-1 basis-48 [overflow-wrap:anywhere]">
        {settings.error
          ? `${unavailable}仍可查看型号参数和关联设备。`
          : "型号登记设置与本站设备目录不一致，请重新读取。仍不一致时请刷新设备运维中心。"}
      </p>
      <Button size="sm" variant="outline" onClick={settings.reload}>
        <RefreshCw />
        重读设置
      </Button>
    </div>
  );
}

function SettingHistory({ setting }: { setting: ModelSetting }) {
  const { station, role } = useStation();
  const path = stationPath(station.id, `assets/model-settings/${encodeURIComponent(setting.model)}/history`);
  const history = useResource<ModelSetting[]>(role, path, String(setting.version));
  const rows = history.data;
  if (rows === undefined) return <Pending {...history} />;
  if (
    setting.stationId !== station.id ||
    !validSettingHistory(rows, station.id, setting.model) ||
    rows.length < setting.version
  )
    return <Pending error="设置历史与本站型号或版本不一致，请重读核对。" reload={history.reload} />;
  return (
    <section className="min-w-0 space-y-2 border-t pt-2 text-(length:--work-note)">
      <div className="flex items-center justify-between gap-2">
        <h4 className="font-medium">型号设置历史 · {rows.length} 条</h4>
        <Button
          type="button"
          size="icon-sm"
          variant="outline"
          title="刷新型号设置历史"
          aria-label="刷新型号设置历史"
          onClick={history.reload}
        >
          <RefreshCw />
        </Button>
      </div>
      {rows.length > setting.version && <p role="status">历史中已有更新版本，请重新加载设置。</p>}
      {!rows.length && <p className="text-muted-foreground">本站尚无该型号的设置历史。</p>}
      <ol className="divide-y">
        {rows.map((item) => (
          <li key={item.version} className="space-y-1.5 py-3 leading-relaxed [overflow-wrap:anywhere]">
            <div className="flex flex-wrap items-center gap-2">
              <RegistrationLabel setting={item} />
              {item.role && roles[item.role].name}
              {item.at && <time dateTime={item.at}>{timestamp(item.at)}</time>}
            </div>
            <p>
              {item.type} · 目录厂家　{item.manufacturer}
            </p>
            <p>厂家工商登记全称　{registeredNameText(item)}</p>
            <p className="whitespace-pre-wrap">备注　{item.note || "无"}</p>
            <p className="whitespace-pre-wrap">原因　{item.reason}</p>
            <p className="text-muted-foreground">当时关联设备　{item.deviceIds.join("、")}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function ModelSettingsPanel({
  setting,
  settings,
  setBlocked,
}: {
  setting?: ModelSetting;
  settings: SettingsResource;
  setBlocked: (blocked: boolean) => void;
}) {
  const { role } = useStation();
  const [editing, setEditing] = useState(false);
  const [history, setHistory] = useState(false);
  if (!setting || !settings.data) return <SettingsUnavailable settings={settings} />;
  const rows = settings.data;
  const conflict = setting.status === "conflict";
  return (
    <section className="min-w-0 space-y-2 rounded-lg border p-3 text-(length:--work-body)">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="panel-title">本站台账登记</h3>
        <RegistrationLabel setting={setting} />
        <Button
          size="icon-sm"
          className="ml-auto"
          variant="outline"
          aria-label="刷新型号登记设置"
          title="刷新型号登记设置"
          disabled={editing}
          onClick={settings.reload}
        >
          <RefreshCw />
        </Button>
      </div>
      <p className="text-muted-foreground leading-relaxed text-(length:--work-note)">
        停用后不可新选，已有登记和现役设备不变。
      </p>
      {!conflict && (
        <div className="space-y-1 wrap-anywhere">
          <p>目录厂家　{setting.manufacturer}</p>
          <p>厂家工商登记全称　{registeredNameText(setting)}</p>
          <p className="text-muted-foreground text-(length:--work-note)">工商全称为本站虚构登记，未经核验。</p>
        </div>
      )}
      {conflict && (
        <p role="alert" className="text-destructive">
          本站同型号的类型或厂家资料冲突，暂不能设置或登记。
        </p>
      )}
      {setting.version > 0 && (
        <div className="space-y-1 leading-relaxed [overflow-wrap:anywhere]">
          <p className="whitespace-pre-wrap">型号备注　{setting.note || "无"}</p>
          <p className="whitespace-pre-wrap">设置原因　{setting.reason}</p>
          <p className="text-muted-foreground text-(length:--work-note)">
            {setting.role && roles[setting.role].name} · {setting.at && timestamp(setting.at)}
          </p>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {role === "operator" && !conflict && (
          <Button size="sm" onClick={() => setEditing(true)}>
            <PencilLine />
            登记设置
          </Button>
        )}
        <Button variant="outline" size="sm" aria-expanded={history} onClick={() => setHistory(!history)}>
          <History />
          {history ? "收起设置历史" : "设置历史"}
        </Button>
        {role !== "operator" && <span className="text-muted-foreground text-(length:--work-note)">只读</span>}
      </div>
      {history && !editing && <SettingHistory setting={setting} />}
      {editing && (
        <ModelSettingEditor
          key={setting.version}
          setting={setting}
          setBlocked={setBlocked}
          close={() => setEditing(false)}
          reload={() => {
            setEditing(false);
            settings.reload();
          }}
          saved={(next) => {
            setEditing(false);
            settings.replace(rows.map((item) => (item === setting ? next : item)));
          }}
        >
          <SettingHistory setting={setting} />
        </ModelSettingEditor>
      )}
    </section>
  );
}
