import { ApiError, errorMessage, jsonRequest, stationPath } from "@/lib/api";
import type { Role, Station } from "@/lib/power";

import type { SiteProfile } from "../stations/profile";
import { authorizedProfile } from "../stations/trial-station";
import { moduleSummary } from "../work/home/overview";
import { type AssetType, assetQuery, type Filters, type ManualModules, matchesStationName, type Stats } from "./assets";

export type StationStats = Stats &
  Pick<SiteProfile, "owner" | "energyType" | "pvModuleCount"> & { stationName: string };

export function distinctStations(stations: Station[]) {
  return Array.from(new Map(stations.map((site) => [site.id, site])).values());
}

export async function verifyStations(role: Role, sites: Station[], signal: AbortSignal) {
  const current = await jsonRequest<Station[]>(role, "/stations", signal);
  const allowed = new Map(current.map((site) => [site.id, site]));
  if (
    allowed.size !== sites.length ||
    sites.some((site) => {
      const item = allowed.get(site.id);
      return !item || item.name !== site.name || item.capacityMW !== site.capacityMW;
    })
  ) {
    throw new ApiError("授权站点或装机资料已变化，请刷新授权站点。", 409);
  }
}

async function forStations<T>(sites: Station[], read: (site: Station) => Promise<T>) {
  return Promise.all(
    sites.map(async (site) => {
      try {
        return await read(site);
      } catch (error) {
        throw new ApiError(`${site.name} · ${errorMessage(error)}`, error instanceof ApiError ? error.status : 0);
      }
    }),
  );
}

export async function comparisonTypes(role: Role, sites: Station[], signal: AbortSignal) {
  await verifyStations(role, sites, signal);
  const groups = await forStations(sites, async (site) => {
    const types = await jsonRequest<AssetType[]>(role, stationPath(site.id, "assets/types"), signal);
    if (!Array.isArray(types) || types.some((entry) => !entry.type || !Array.isArray(entry.models))) {
      throw new ApiError("设备类型资料不完整", 409);
    }
    return types;
  });
  const models = new Map<string, Set<string>>();
  for (const entry of groups.flat()) {
    const choices = models.get(entry.type) ?? new Set<string>();
    for (const model of entry.models) choices.add(model);
    models.set(entry.type, choices);
  }
  return Array.from(models, ([type, choices]) => ({ type, models: Array.from(choices) }));
}

function count(value: number) {
  return Number.isSafeInteger(value) && value >= 0;
}

function checkStats(site: Station, row: Stats) {
  if (row.stationId !== site.id) throw new ApiError("统计结果与请求站点不匹配", 409);
  if (!matchesStationName(site.name, row.stationName)) {
    throw new ApiError("统计站名与授权站点不一致，请刷新授权站点", 409);
  }
  if (!Number.isFinite(row.capacityMW) || row.capacityMW < 0 || row.capacityMW !== site.capacityMW) {
    throw new ApiError("装机容量与站点资料不一致，请刷新授权站点", 409);
  }
  if (!row.byType || typeof row.byType !== "object" || Array.isArray(row.byType) || !row.byStatus) {
    throw new ApiError("设备分类或状态缺失", 409);
  }
  const byType = Object.values(row.byType);
  if (
    ![
      row.total,
      row.componentCount,
      row.marked,
      row.unmarked,
      row.byStatus.warning,
      row.byStatus.normal,
      ...byType,
    ].every(count) ||
    row.marked + row.unmarked !== row.total ||
    row.byStatus.normal + row.byStatus.warning !== row.total ||
    byType.reduce((sum, value) => sum + value, 0) !== row.total
  ) {
    throw new ApiError("设备数量或分类统计不完整", 409);
  }
}

export function comparisonStats(role: Role, sites: Station[], filters: Filters, signal: AbortSignal, ledger = false) {
  const readModules = ledger && wholeStation(filters);
  return forStations(sites, async (site): Promise<StationStats> => {
    // Area and model class identifiers belong to one station only.
    const query = assetQuery(site.id, { ...filters, modelClassId: "" });
    const row = await jsonRequest<Stats>(role, stationPath(site.id, `assets/stats${query}`), signal);
    checkStats(site, row);
    const needAttributes = !row.owner?.trim() || !row.energyType?.trim();
    let profile: SiteProfile | undefined;
    if (readModules || needAttributes) {
      profile = await jsonRequest<SiteProfile>(role, stationPath(site.id, "sites"), signal);
      const matches = readModules
        ? authorizedProfile(site, profile)
        : profile.stationId === site.id && matchesStationName(site.name, profile.name);
      if (!matches) {
        throw new ApiError("档案与授权站点不一致，请刷新授权站点", 409);
      }
    }
    const { owner, energyType } = needAttributes && profile ? profile : row;
    if (!owner?.trim() || !energyType?.trim()) throw new ApiError("站点档案缺少对应业主或能源类型", 409);
    return {
      ...row,
      stationName: site.name,
      owner,
      energyType,
      pvModuleCount: readModules ? profile?.pvModuleCount : undefined,
    };
  });
}

const ledgerTypes = ["线路", "主变", "SVG", "高压开关柜", "接地变", "箱变", "风机", "逆变器", "组件"];

const moduleHeaders = {
  profile: "组件档案登记（块）",
  connected: "组件（接入行数）",
  manual: "组件手工登记数量",
};

export type ModuleRegistration = { blocks: number | null; label: string };

function registration(pvModuleCount: StationStats["pvModuleCount"]): ModuleRegistration {
  if (pvModuleCount === undefined) return { blocks: null, label: "未返回" };
  if (pvModuleCount === null) return { blocks: null, label: "未填报" };
  if (!count(pvModuleCount)) return { blocks: null, label: "未核齐" };
  return { blocks: pvModuleCount, label: "已登记" };
}

// 手工登记按数量统计，单独核对，不能拿接入设备的行数或部件数补缺。
function checkedModules({ manualModules: data }: StationStats) {
  if (data === undefined) return;
  if (!data || !count(data.records) || !count(data.recorded) || data.recorded > data.records) return null;
  const { records, recorded, quantity } = data;
  if (records > 0 && recorded === records) {
    if (quantity === null || !count(quantity) || quantity < records || quantity > records * 999999999) return null;
  } else if (quantity !== null) return null;
  return data;
}

export function comparisonTable(rows: StationStats[], types: string[], ledger = false) {
  const kinds = ledger ? [...new Set([...ledgerTypes, ...types])] : types;
  const fields = ["全站装机 (MW)", "设备 (台)", "部件 (件)", "已标注 (台)", "告警 (台)"];
  const stats = rows.map((row) => [row.capacityMW, row.total, row.componentCount, row.marked, row.byStatus.warning]);
  const counts = rows.map((row) => kinds.map((kind) => (Object.hasOwn(row.byType, kind) ? row.byType[kind] : 0)));
  const sum = (keys: string[], values: number[][]) =>
    keys.map((_, column) => values.reduce((total, cells) => total + cells[column], 0));
  if (ledger) {
    const approved = rows.every((row) => row.approvedMW != null)
      ? rows.reduce((total, row) => total + (row.approvedMW ?? 0), 0).toFixed(3)
      : "";
    const { sum: blocks, reported } = moduleSummary(rows);
    const coverage = `已登记 ${reported} / ${rows.length} 站`;
    return {
      typeCount: kinds.length,
      registrations: {
        body: rows.map((row) => registration(row.pvModuleCount)),
        footer: {
          blocks,
          label: blocks !== null && reported < rows.length ? `已填小计 · ${coverage}` : coverage,
        },
      },
      manualModules: rows.map(checkedModules),
      headers: [
        "序号",
        "电站名称",
        "核定容量（MW）",
        ...kinds.map((kind) => (ledgerTypes.includes(kind) ? kind : `类型 · ${kind}`)),
        "业主",
        "能源类型",
        ...fields,
        "站点编号",
      ],
      body: rows.map((row, i) => [
        String(i + 1).padStart(3, "0"),
        row.stationName,
        row.approvedMW?.toFixed(3) ?? "",
        ...kinds.map((kind, col) => (Object.hasOwn(row.byType, kind) ? counts[i][col] : "")),
        row.owner,
        row.energyType,
        ...stats[i],
        row.stationId,
      ]),
      footer: [
        "",
        "合计",
        approved,
        ...sum(kinds, counts).map((total, col) =>
          rows.some((row) => Object.hasOwn(row.byType, kinds[col])) ? total : "",
        ),
        "",
        "",
        ...sum(fields, stats),
        "",
      ],
    };
  }
  return {
    typeCount: 0,
    headers: ["电站（虚构样例）", "业主", "能源类型", ...fields, ...kinds.map((kind) => `类型 · ${kind} (台)`)],
    body: rows.map((row, i) => [
      `${row.stationName} · ${row.stationId}`,
      row.owner,
      row.energyType,
      ...stats[i],
      ...counts[i],
    ]),
    footer: [`合计 · ${rows.length} 站`, "", "", ...sum(fields, stats), ...sum(kinds, counts)],
  };
}

export type ComparisonTable = ReturnType<typeof comparisonTable>;

function csvCell(value: string | number) {
  if (typeof value === "number") return String(value);
  const safe = /^[=+@-]/.test(value.trimStart().normalize("NFKC")) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

function deviceFilters(filters: Filters) {
  return [
    filters.q.trim() && `关键词 ${filters.q.trim()}`,
    filters.type && `类型 ${filters.type}`,
    filters.model && `型号 ${filters.model}`,
    filters.status && (filters.status === "normal" ? "正常" : "告警"),
    filters.marking && (filters.marking === "marked" ? "已标注" : "未标注"),
    filters.locked && (filters.locked === "true" ? "已锁定" : "未锁定"),
  ].filter(Boolean);
}

function wholeStation(filters: Filters) {
  return !filters.modelClassId && !deviceFilters(filters).length;
}

export function manualModuleSummary(table: ComparisonTable, filters: Filters) {
  const body = table.manualModules;
  if (!Array.isArray(body) || !body.length || !wholeStation(filters)) return;
  const footer: ManualModules = { records: 0, recorded: 0, quantity: 0 };
  for (const data of body) {
    if (!data) return { body, footer: null };
    footer.records += data.records;
    footer.recorded += data.recorded;
    if (!count(footer.records)) return { body, footer: null };
    if (footer.quantity !== null && data.quantity !== null) {
      footer.quantity += data.quantity;
      if (!count(footer.quantity)) footer.quantity = null;
    } else footer.quantity = null;
  }
  return { body, footer };
}

type ManualResult = ManualModules | null | undefined;
export type ManualReading = { data: ManualResult; label: string };

function manualReading(data: ManualResult, sites?: ManualResult[]): ManualReading {
  if (data === undefined || sites?.every((row) => row === undefined)) return { data, label: "本次未返回" };
  if (!data) return { data, label: sites?.includes(undefined) ? "有站未返回" : "手工数据未核齐" };
  if (!data.records) return { data, label: "无手工记录" };
  if (sites?.some((row) => row?.records === 0)) return { data, label: "有站无手工记录" };
  if (data.recorded < data.records) return { data, label: data.recorded ? "数量未填齐" : "数量未填报" };
  return { data, label: data.quantity === null ? "数量未核齐" : "数量已填齐" };
}

export function moduleColumns(table: ComparisonTable, filters: Filters) {
  const registrations = wholeStation(filters) ? table.registrations : undefined;
  const summary = manualModuleSummary(table, filters);
  const manual = summary && {
    body: summary.body.map((data) => manualReading(data)),
    footer: manualReading(summary.footer, summary.body),
  };
  const headers = table.headers.flatMap((header) =>
    header === "组件"
      ? [
          ...(registrations ? [moduleHeaders.profile] : []),
          moduleHeaders.connected,
          ...(manual ? [moduleHeaders.manual] : []),
        ]
      : header,
  );
  return { registrations, manual, headers };
}

export function comparisonCSV(table: ComparisonTable, filters: Filters) {
  const selected = deviceFilters(filters);
  const scope = selected.length ? selected.join("、") : "全部设备";
  const { registrations, manual } = moduleColumns(table, filters);
  const headers = table.headers.map((header) => (header === "组件" ? moduleHeaders.connected : header));
  const moduleIndex = headers.indexOf(moduleHeaders.connected);
  if (registrations) headers.splice(moduleIndex, 0, moduleHeaders.profile, "组件档案登记情况");
  const extra = manual
    ? ["组件手工登记情况", moduleHeaders.manual, "组件登记覆盖（已填行数）", "组件登记覆盖（台账行数）"]
    : [];
  const lines = [
    [...headers, ...extra, "设备筛选（不折算全站装机）"],
    ...[...table.body, table.footer].map((row, index) => {
      const footer = index === table.body.length;
      const reading = footer ? manual?.footer : manual?.body[index];
      const data = reading?.data;
      const profile = footer ? registrations?.footer : registrations?.body[index];
      const values = reading ? [reading.label, data?.quantity ?? "", data?.recorded ?? "", data?.records ?? ""] : [];
      const cells = [...row, ...values, scope];
      if (profile) cells.splice(moduleIndex, 0, profile.blocks ?? "", profile.label);
      return cells;
    }),
  ];
  return `\uFEFF${lines.map((line) => line.map(csvCell).join(",")).join("\r\n")}\r\n`;
}
