import type { ComponentProps, ReactNode } from "react";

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

export function Heading({ children, reload }: { children: ReactNode; reload: () => void }) {
  const { station, role } = useStation();
  return (
    <>
      <PageHeading
        title="安全培训与持证"
        detail={`${station.name} · 虚构样例${role === "operator" ? "" : " · 只读"}`}
        reload={reload}
      >
        {children}
      </PageHeading>
      <TabsList aria-label="安全培训与持证" className="max-w-full">
        <TabsTrigger value="records">培训工作填报</TabsTrigger>
        <TabsTrigger value="certificates">证件台账</TabsTrigger>
        <TabsTrigger value="statistics">持证统计</TabsTrigger>
      </TabsList>
    </>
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
    if (kind === "records") body.attendees = Number(body.attendees);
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
