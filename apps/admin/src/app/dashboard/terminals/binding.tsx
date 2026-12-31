import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { timestamp } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { resumeTaskFocus } from "../tasks/_components/task-focus";
import { type Binding, endReasons, type Person, type TerminalRow } from "./terminal";

export function resumeBindingEntry(list: HTMLElement, id: string) {
  const rows = list.querySelectorAll<HTMLTableRowElement>("tr[data-terminal-id]");
  const row = Array.from(rows).find((item) => item.dataset.terminalId === id);
  resumeTaskFocus(row?.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]') ?? list);
}

export function BindingHistory({ entries }: { entries: Binding[] }) {
  return (
    <section className="min-w-0 space-y-2 border-t pt-4 wrap-anywhere" aria-label="绑定历史">
      <h3 className="font-medium">绑定历史</h3>
      {entries.length === 0 && <p className="text-muted-foreground text-(length:--work-note)">暂无人员绑定记录</p>}
      <ol className="space-y-2">
        {entries.map((entry) => (
          <li key={entry.boundVersion} className="bg-muted/50 space-y-1 rounded-lg p-3">
            <div className="flex flex-wrap justify-between gap-1">
              <span>{entry.personName}</span>
              <span className="text-muted-foreground text-(length:--work-note)">
                {entry.endReason ? endReasons[entry.endReason] : "当前绑定"}
              </span>
            </div>
            <p className="text-muted-foreground text-(length:--work-note) tabular-nums">
              绑定于 {timestamp(entry.boundAt)} · V{entry.boundVersion}
            </p>
            {entry.endedAt && (
              <p className="text-muted-foreground text-(length:--work-note) tabular-nums">
                结束于 {timestamp(entry.endedAt)} · V{entry.endVersion}
              </p>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

export function BindingSummary({ row, selected }: { row: TerminalRow; selected?: Person | null }) {
  const id = useId();
  const review = selected !== undefined;
  return (
    <>
      <div className="bg-muted/60 space-y-1 rounded-lg p-3 [overflow-wrap:anywhere]">
        <h3
          ref={review ? resumeTaskFocus : undefined}
          tabIndex={-1}
          aria-describedby={review ? `${id}-change ${id}-effect` : undefined}
          className="focus-visible:outline-ring font-medium focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          {row.name} · {row.code}
        </h3>
        <div id={`${id}-change`} className="space-y-1">
          <p>当前绑定　{row.boundPerson?.name ?? "未绑定"}</p>
          {review && <p className="font-medium">确认后　{selected?.name ?? "未绑定"}</p>}
        </div>
      </div>
      {review && (
        <p id={`${id}-effect`}>
          {row.boundPerson && "确认后将结束当前绑定并保留历史。"}
          此操作仅更新本机演示台账，不授予现场作业权限。
        </p>
      )}
    </>
  );
}

export function BindingFields({
  row,
  selected,
  choose,
  busy,
}: {
  row: TerminalRow;
  selected?: Person | null;
  choose: (person: Person | null | undefined) => void;
  busy: boolean;
}) {
  const { role, station } = useStation();
  const people = useResource<Person[]>(role, row.codeConflict ? null : stationPath(station.id, "terminals/people"));
  const candidates = people.data?.filter((item) => item.id !== row.boundPerson?.id);
  const [returnTo, setReturnTo] = useState<string | null>();
  return (
    <>
      <BindingSummary row={row} selected={selected} />
      {selected === undefined ? (
        <>
          {row.codeConflict && <p className="text-destructive">历史编号重复，当前只能解绑。请先维护编号再绑定人员。</p>}
          {!row.codeConflict && !candidates && <Pending {...people} />}
          {candidates && candidates.length === 0 && <Empty>本站暂无其他可选人员</Empty>}
          {candidates && candidates.length > 0 && (
            <fieldset className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
              <legend className="mb-2 font-medium">选择本站人员</legend>
              {candidates.map((person) => (
                <Button
                  key={person.id}
                  ref={returnTo === person.id ? resumeTaskFocus : undefined}
                  type="button"
                  className="h-auto min-h-9 wrap-anywhere whitespace-normal"
                  variant="outline"
                  onClick={() => choose(person)}
                >
                  {person.name}
                </Button>
              ))}
            </fieldset>
          )}
          {row.boundPerson && (
            <Button
              ref={returnTo === null ? resumeTaskFocus : undefined}
              type="button"
              variant="destructive"
              onClick={() => choose(null)}
            >
              解除当前绑定
            </Button>
          )}
        </>
      ) : (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => {
            setReturnTo(selected?.id ?? null);
            choose(undefined);
          }}
        >
          重新选择
        </Button>
      )}
    </>
  );
}
