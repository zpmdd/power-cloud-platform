import { type ComponentProps, createContext, type ReactNode, useContext, useState } from "react";

import { createPortal } from "react-dom";
import { toast } from "sonner";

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
import { TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useOperation } from "@/hooks/use-resource";
import { jsonRequest, stationPath } from "@/lib/api";

import { PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Failure } from "../_components/state";

export type Entry = { id: string; version: number; updatedAt: string };

// 只在与系统选项或合计并列时标出原名，原名已有引号也保留。查询始终用原值。
export function choiceLabel(name: string) {
  return `「${name}」`;
}

export function FilterChoice({
  label,
  value,
  options,
  userNamed,
  change,
}: {
  label: string;
  value: string;
  options: [string, string][];
  userNamed?: boolean;
  change: (next: string) => void;
}) {
  const all = `全部${label}`;
  const choices = value && !options.some(([id]) => id === value) ? [[value, value], ...options] : options;
  const items = choices.map(([id, name]) => ({ id, name, text: userNamed ? choiceLabel(name) : name }));
  const selected = items.find((item) => item.id === value)?.text ?? all;
  return (
    <div className="grid min-w-0 gap-2">
      <span className="text-sm leading-none font-medium">{label}</span>
      <Select value={`v${value}`} onValueChange={(next) => change(next.slice(1))}>
        <SelectTrigger
          aria-label={label}
          title={selected}
          className="w-full min-w-0 *:data-[slot=select-value]:min-w-0"
        >
          <SelectValue>
            <span className="truncate whitespace-pre">{selected}</span>
          </SelectValue>
        </SelectTrigger>
        <SelectContent position="popper" className="max-w-[min(30rem,90vw)]">
          <SelectItem value="v" title={all}>
            {all}
          </SelectItem>
          {items.map(({ id, name, text }) => (
            <SelectItem
              key={id}
              value={`v${id}`}
              textValue={name}
              title={text}
              className="wrap-anywhere whitespace-pre-wrap"
            >
              {text}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

const HeadingSlot = createContext<HTMLDivElement | null>(null);

// 页签独立于按月或身份重建的正文。各栏仍管理自己的操作，键盘顺序保持标题、页签、正文。
export function TrainingSections({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  return (
    <>
      <div className="contents" ref={setSlot} />
      <TabsList aria-label="安全培训与持证" className="max-w-full">
        <TabsTrigger value="records">培训工作填报</TabsTrigger>
        <TabsTrigger value="certificates">证件台账</TabsTrigger>
        <TabsTrigger value="statistics">持证统计</TabsTrigger>
      </TabsList>
      <HeadingSlot.Provider value={slot}>{children}</HeadingSlot.Provider>
    </>
  );
}

export function Heading({ children }: { children?: ReactNode }) {
  const { station, role } = useStation();
  const slot = useContext(HeadingSlot);
  if (!slot) return null;
  return createPortal(
    <PageHeading title="安全培训与持证" detail={`${station.name} · 虚构样例${role === "operator" ? "" : " · 只读"}`}>
      {children}
    </PageHeading>,
    slot,
  );
}

export function Field({ label, name, ...props }: ComponentProps<typeof Input> & { label: string; name: string }) {
  return (
    <div className="grid min-w-0 gap-2">
      <Label htmlFor={`training-${name}`}>{label}</Label>
      <Input id={`training-${name}`} name={name} maxLength={60} required {...props} />
    </div>
  );
}

export function Editor({
  kind,
  entry,
  children,
  close,
  refresh,
  saved,
}: {
  kind: "records" | "certificates";
  entry?: Entry;
  children: ReactNode;
  close: () => void;
  refresh: () => void;
  saved: () => void;
}) {
  const { station, role } = useStation();
  const { busy, execute, failure } = useOperation();
  const label = kind === "records" ? "培训记录" : "证件";
  const path = stationPath(station.id, `training/${kind}${entry ? `/${entry.id}` : ""}`);
  function submit(form: HTMLFormElement) {
    const body: Record<string, unknown> = Object.fromEntries(new FormData(form));
    if (kind === "records") {
      body.attendees = Number(body.attendees);
      if (body.workStatus === "unregistered") delete body.workStatus;
    }
    if (entry) body.version = entry.version;
    void execute(
      (signal) => jsonRequest<Entry>(role, path, signal, { method: entry ? "PUT" : "POST", body }),
      (next) => {
        toast.success(`${label}已保存 · V${next.version}`);
        saved();
      },
    );
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent showCloseButton={!busy} className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {entry ? "修改" : "新增"}
            {label}
          </DialogTitle>
          <DialogDescription>
            {station.name} {entry && ` · V${entry.version}`} · 仅填写虚构信息
          </DialogDescription>
        </DialogHeader>
        <form
          id="training-editor"
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            submit(event.currentTarget);
          }}
        >
          <fieldset disabled={busy} className="grid min-w-0 gap-4 sm:grid-cols-2">
            {children}
          </fieldset>
          <Failure failure={failure} onRefresh={refresh} />
        </form>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={close}>
            取消
          </Button>
          <Button type="submit" form="training-editor" disabled={busy || failure?.conflict}>
            {busy ? "正在保存…" : `保存${label}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// 只让当前页、当前回执中的行参与修改。换页或重查后不沿用旧对象。
export function useVisibleSelection<T>(rows: T[], selectAllLabel = "选择本页全部记录") {
  const [selected, setSelected] = useState<T[]>([]);
  if (selected.some((row) => !rows.includes(row))) setSelected([]);
  const all = rows.length > 0 && selected.length === rows.length;
  return {
    single: selected.length === 1 ? selected[0] : undefined,
    header: (
      <input
        type="checkbox"
        aria-label={selectAllLabel}
        disabled={!rows.length}
        checked={all}
        ref={(element) => {
          if (element) element.indeterminate = !all && selected.length > 0;
        }}
        onChange={() => setSelected(all ? [] : rows)}
      />
    ),
    checkbox: (row: T, label: string) => (
      <input
        type="checkbox"
        aria-label={`选择${label}`}
        checked={selected.includes(row)}
        onChange={(event) =>
          setSelected(event.target.checked ? [...selected, row] : selected.filter((item) => item !== row))
        }
      />
    ),
  };
}
