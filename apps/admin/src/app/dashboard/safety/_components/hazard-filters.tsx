import { Info } from "lucide-react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import { RowInfo } from "../../organization/list-tools";
import { dateLabels, type HazardFilters } from "./hazard-ledger";

type Props = {
  filters: HazardFilters;
  owners: string[];
  change: (patch: Partial<HazardFilters>) => void;
};

const ownerLabel = (name: string) => (name ? `「${name}」` : "全部责任人");

export function HazardConditions({ filters, owners, change }: Props) {
  const selectedOwner = ownerLabel(filters.owner);
  return (
    <div
      id="hazard-conditions"
      className="bg-muted/25 grid items-end gap-3 border-y px-4 py-3 @sm:grid-cols-2 @xl:px-5 @5xl:grid-cols-6"
    >
      <div className="min-w-0 space-y-1.5">
        <Label htmlFor="hazard-location">隐患位置</Label>
        <Input
          type="search"
          id="hazard-location"
          aria-label="隐患位置"
          placeholder="位置关键词"
          value={filters.location}
          onChange={(event) => change({ location: event.target.value })}
        />
      </div>
      <div className="min-w-0 space-y-1.5">
        <Label htmlFor="hazard-owner">当前责任人</Label>
        <Select
          value={filters.owner ? `#${filters.owner}` : "*"}
          onValueChange={(value) => change({ owner: value === "*" ? "" : value.slice(1) })}
        >
          <SelectTrigger
            className="w-full min-w-0 *:data-[slot=select-value]:min-w-0"
            id="hazard-owner"
            aria-label="当前责任人"
            title={selectedOwner}
          >
            <SelectValue>
              <span className="truncate whitespace-pre">{selectedOwner}</span>
            </SelectValue>
          </SelectTrigger>
          <SelectContent position="popper" className="max-w-[min(26rem,90vw)]">
            <SelectItem value="*" title="全部责任人">
              全部责任人
            </SelectItem>
            {owners.map((owner) => (
              <SelectItem
                key={owner}
                value={`#${owner}`}
                textValue={owner}
                title={ownerLabel(owner)}
                className="wrap-anywhere whitespace-pre-wrap"
              >
                {ownerLabel(owner)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {(["found", "closed"] as const).map((kind) => (
        <fieldset key={kind} className="col-span-full min-w-0 @5xl:col-span-2">
          <legend className="mb-1.5 text-sm font-medium">
            {kind === "found" ? "发现日" : "复查销号日"}
            {kind === "closed" && (
              <RowInfo label="日期筛选口径" icon={<Info aria-hidden />}>
                <p>含起止日。复查销号日按北京时间，未记录销号时间的隐患不匹配销号日期。</p>
                <p>仅看本期时，发现日还须在报表周期内。</p>
              </RowInfo>
            )}
          </legend>
          <div className="grid min-w-0 grid-cols-1 gap-2 @sm:grid-cols-2">
            {(["From", "To"] as const).map((side) => {
              const key = `${kind}${side}` as const;
              const update = (value: string, validity?: ValidityState) =>
                change({ [key]: validity?.badInput ? null : value });
              return (
                <Label key={key} className="text-muted-foreground flex min-w-0 items-center gap-1 text-sm">
                  {side === "From" ? "从" : "至"}
                  <Input
                    className="text-foreground min-w-0 px-1 text-sm"
                    type="date"
                    aria-label={dateLabels[key]}
                    min="1000-01-01"
                    max="9999-12-31"
                    value={filters[key] ?? ""}
                    onInput={(event) => {
                      const { value, validity } = event.currentTarget;
                      if (validity.badInput || filters[key] === null) update(value, validity);
                    }}
                    onChange={(event) => update(event.currentTarget.value, event.currentTarget.validity)}
                  />
                </Label>
              );
            })}
          </div>
        </fieldset>
      ))}
    </div>
  );
}
