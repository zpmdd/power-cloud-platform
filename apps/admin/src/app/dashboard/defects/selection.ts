type Order = { stationId: string; id: string };

// 来源单需要唯一匹配。普通列表可以在没有记忆项时默认选择首行。
export function selectOrder<T extends Order>(
  records: readonly T[],
  stationId: string,
  selectedId: string,
  recordDefectId?: string,
) {
  if (recordDefectId !== undefined) {
    if (!recordDefectId) return;
    const matches = records.filter((row) => row.stationId === stationId && row.id === recordDefectId);
    return matches.length === 1 ? matches[0] : undefined;
  }
  return (
    records.find((row) => row.stationId === stationId && row.id === selectedId) ??
    records.find((row) => row.stationId === stationId)
  );
}
