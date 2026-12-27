import { useEffect, useMemo, useState } from "react";

import { useResource } from "@/hooks/use-resource";
import { errorMessage, stationPath } from "@/lib/api";

import { useStation } from "../../_components/scope";
import { type ComparisonStation, readComparison } from "../../reports/comparison";
import { type AnnualReport, generationValues, matchesAnnual, type Summary } from "../../reports/report";
import type { SiteProfile } from "../../stations/profile";
import type { SiteEnergy } from "./overview";

function reading(row: Summary) {
  return { actualKwh: generationValues(row).actualKwh, dayCount: row.dayCount };
}

export function useGeneration(all: boolean, profiles?: SiteProfile[], profileError?: string) {
  const { station, role, month } = useStation();
  const year = month.slice(0, 4);
  const index = Number(month.slice(5)) - 1;
  const query = useMemo(() => {
    if (!all || !profiles) return null;
    const sites = profiles.map(({ stationId: id, name, capacityMW, owner }) => ({ id, name, capacityMW, owner }));
    return { sites, year, role };
  }, [all, profiles, year, role]);
  const [batch, setBatch] = useState<{
    query: typeof query;
    rows?: ComparisonStation[] | null;
    error?: string;
  } | null>(null);

  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    const { signal } = controller;
    const period = { year: query.year, start: 1, end: 12 };
    void readComparison(query.role, query.sites, period, signal).then(
      (result) => {
        if (!signal.aborted) setBatch({ query, rows: result ? result.report.stations : null });
      },
      (error) => {
        if (!signal.aborted) setBatch({ query, error: errorMessage(error) });
      },
    );
    return () => controller.abort();
  }, [query]);

  // 只有已确认缺少多站接口的旧服务才回到本站年报。
  const result = batch?.query === query ? batch : undefined;
  const legacy = result?.rows === null;
  const single = useResource<AnnualReport>(
    role,
    all && !legacy ? null : stationPath(station.id, `reports/annual?year=${year}`),
  );
  let rows: SiteEnergy[] | undefined;
  let error: string | undefined;
  if (all && !legacy) {
    error = profileError ?? result?.error;
    // readComparison 已核对站序、站名、装机、年份、各月及合计。
    rows = result?.rows?.map(({ stationId, grid }, i) => ({
      stationId,
      energyType: profiles?.[i].energyType,
      monthly: grid.months[index].metrics.generation,
      annual: grid.total.metrics.generation,
    }));
  } else {
    const report = single.data;
    if (report && matchesAnnual(report, station.id, year)) {
      rows = [
        {
          stationId: station.id,
          energyType: profiles?.find((site) => site.stationId === station.id)?.energyType,
          monthly: reading(report.months[index]),
          annual: reading(report.total),
        },
      ];
    } else error = single.error ?? (report ? "年报与本站或所选年份不符，请刷新。" : undefined);
  }
  return { rows, current: rows?.find((row) => row.stationId === station.id), error, legacy };
}
