import { useId, useState } from "react";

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
import { Textarea } from "@/components/ui/textarea";
import { useOperation, useResource } from "@/hooks/use-resource";
import { ApiError, jsonRequest, stationPath } from "@/lib/api";
import { timestamp } from "@/lib/power";

import { useDiscardChanges } from "../_components/discard-changes";
import { restoreButtonFocus } from "../_components/return-focus";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import {
  type ArchiveEvent,
  type ArchiveTarget,
  archivePath,
  archivePathLabel,
  archiveReasons,
  archiveSnapshot,
  archiveStatus,
  readArchiveHistory,
  readArchiveReceipt,
  retainedItem,
  validReason,
  verifiedArchive,
} from "./catalog-archive-model";
import { DirectoryAction, focusDirectoryTitle, useReviewTitle } from "./directory-actions";
import type { Department, Directory, Named, ProfileRole } from "./organization";

export function ArchiveSwitch({ archived, change }: { archived: boolean; change: (value: boolean) => void }) {
  return (
    <fieldset className="flex gap-1" aria-label="目录范围">
      {[false, true].map((value) => (
        <Button
          key={String(value)}
          size="sm"
          variant={archived === value ? "secondary" : "ghost"}
          aria-pressed={archived === value}
          onClick={() => change(value)}
        >
          {value ? "只看留档" : "现行"}
        </Button>
      ))}
    </fieldset>
  );
}

export type OpenArchive = (target: ArchiveTarget, trigger: HTMLButtonElement | null) => void;
export function ArchiveRow({
  data,
  target,
  readOnly,
  open,
}: {
  data: Directory;
  target: ArchiveTarget;
  readOnly: boolean;
  open: OpenArchive;
}) {
  const status = archiveStatus(data, target);
  const item = data[target.group].find((row) => row.id === target.id);
  if (!status || !item) return null;
  const restricted = readOnly || data.fictional !== true || archiveReasons(data, target).length > 0;
  const action = status.archived ? "原号还原" : "留档";
  const name = restricted ? "留档记录" : `${action}与记录`;
  const description = restricted ? `留档记录，仅查${action}限制与记录` : name;
  const label = `${description} · ${target.group === "roles" ? "角色" : "部门"}${item.name}（${item.id}）`;
  return <DirectoryAction name={name} label={label} select={(trigger) => open(target, trigger)} />;
}

const labels = { archive: "留档", restore: "还原" };

export function ArchiveValues({ item, path }: { item: Department | ProfileRole; path: Named[] }) {
  return (
    <div className="space-y-1 text-sm wrap-anywhere">
      <p>
        {item.name}（{item.id}）
      </p>
      {"parentId" in item ? (
        <>
          <p>上级路径 · {archivePathLabel(path)}</p>
          <p>
            {item.kind} · 类别编码 {item.code} · 同级排序 {item.sort ?? "—"} · {item.enabled ? "启用" : "停用"}
          </p>
        </>
      ) : (
        <>
          <p>
            权限字符 {item.code} · 显示顺序 {item.displayOrder ?? "—"} · {item.assignable ? "允许新分配" : "停止新分配"}
          </p>
          <p>
            创建于 {timestamp(item.createdAt)} · 动作 {item.permissions.length} 项 · 指定部门{" "}
            {item.departmentIds.length} 个
          </p>
        </>
      )}
    </div>
  );
}

export function ArchiveTimeline({ events }: { events: ArchiveEvent[] }) {
  return (
    <section className="space-y-2 border-t pt-3">
      <h3 className="font-medium">{events.length ? `原号留档与还原记录（${events.length}）` : "本号尚无留档记录"}</h3>
      {events.map((event) => (
        <details key={event.version} className="rounded-md border p-2 text-sm">
          <summary className="cursor-pointer">
            V{event.version} · {labels[event.action]} · {timestamp(event.at)}
          </summary>
          <p className="my-2 wrap-anywhere whitespace-pre-wrap">原因 · {event.reason}</p>
          <ArchiveValues item={event.item} path={event.parentPath} />
        </details>
      ))}
    </section>
  );
}

type Review = {
  message: string;
  receipt?: ArchiveEvent;
  latest?: Directory;
  events?: ArchiveEvent[];
  checked?: boolean;
};

type Props = {
  trigger: HTMLButtonElement | null;
  data: Directory;
  target: ArchiveTarget;
  readOnly: boolean;
  close: () => void;
  replace: (next: Directory) => void;
  refresh: () => void;
};

export function CatalogArchive({ data, target, trigger, readOnly, close, replace, refresh }: Props) {
  const { station, role } = useStation();
  const { group, id } = target;
  const status = archiveStatus(data, target);
  const item = data[group].find((row) => row.id === id);
  const action = status?.archived ? "restore" : "archive";
  const title = labels[action];
  const root = stationPath(data.stationId, "organization");
  const path = `${root}/catalog-archive/${group}/${encodeURIComponent(id)}`;
  const local = station.id === data.stationId;
  const history = useResource<unknown>(role, local && status && item ? path : null, String(data.version));
  const events = readArchiveHistory(history.data, data, target);
  const reasons = archiveReasons(data, target);
  const reasonId = useId();
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const heading = useReviewTitle(confirming);
  const [review, setReview] = useState<Review | undefined>(undefined);
  const { busy, execute } = useOperation();
  const input = reason.trim();
  const blocked =
    readOnly ||
    role !== "operator" ||
    !local ||
    data.fictional !== true ||
    (group === "departments" && data.departmentEditing !== true);
  const changed = events && !retainedItem(data, target, events);
  const writable = !blocked && !reasons.length && !!events && !changed && !review;
  const ready = writable && validReason(input) && !busy;
  useScopeChangeNotice("请先完成目录记录核对或关闭窗口。", { navigation: true });
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    !!reason || !!review,
    review ? "本次结果尚未确认。继续将关闭核对并读取现行目录，请勿重复提交。" : "将放弃本次填写的原因。",
  );
  function dismiss() {
    if (busy || (review && !review.checked)) return;
    confirmDiscard(() => {
      close();
      if (review?.latest) replace(review.latest);
      else if (review) refresh();
    });
  }

  // 确认后仅提交一次。待核状态下只能按原站、原组、原号重读。
  function submitOrRead() {
    if (busy || !local || (!review && (!ready || !confirming))) return;
    void execute(
      async (signal): Promise<Review> => {
        let receipt = review?.receipt;
        if (!review) {
          try {
            const result = await jsonRequest<unknown>(role, path, signal, {
              method: "PUT",
              body: { version: data.version, action, reason: input },
            });
            receipt = readArchiveReceipt(result, data, target, action, input);
          } catch (error) {
            if (error instanceof ApiError && [400, 404, 409].includes(error.status))
              return { message: `${error.message} 请重读目录和本号记录。` };
          }
        }
        const pending = {
          receipt,
          checked: !!review,
          message: "目录与本号记录未能完整对应，请重读，勿重复提交。",
        };
        try {
          const latest = archiveSnapshot(await jsonRequest<unknown>(role, root, signal), data);
          if (!latest || latest.version < (review?.latest?.version ?? receipt?.version ?? data.version)) return pending;
          const records = readArchiveHistory(await jsonRequest<unknown>(role, path, signal), latest, target);
          if (!records || !retainedItem(latest, target, records)) return pending;
          return {
            ...pending,
            latest,
            events: records,
            message: receipt ? "请分别核对本次回执和当前目录。" : "未取得有效回执，现有记录不能证明本次提交成功。",
          };
        } catch {
          return pending;
        }
      },
      (result) => {
        const { receipt, latest, events: records } = result;
        if (receipt && latest && records && events && verifiedArchive(data, receipt, latest, records, events)) {
          replace(latest);
          close();
          toast.success(`${item?.name}（${id}）已${title}并核对 · V${receipt.version}`);
        } else {
          setReview(result);
        }
      },
    );
  }

  if (!item || !status || !local) return null;
  const current = review?.latest && archiveStatus(review.latest, target);
  return (
    <Dialog open onOpenChange={(open) => !open && dismiss()}>
      <DialogContent
        onOpenAutoFocus={focusDirectoryTitle}
        onCloseAutoFocus={trigger ? (event) => restoreButtonFocus(trigger, event) : undefined}
        className="max-h-[90dvh] grid-cols-1 overflow-y-auto wrap-anywhere sm:max-w-xl"
        showCloseButton={false}
      >
        <DialogHeader>
          <DialogTitle ref={heading} tabIndex={-1}>
            {group === "departments" ? "部门" : "目录角色"}
            {confirming ? ` · 核对${title}` : "留档记录"} · {status.archived ? "留档中" : "现行"}
          </DialogTitle>
          <DialogDescription className="text-balance wrap-anywhere">
            {station.name}（{data.stationId}） · 原目录 V{data.version} · 仅此虚构档案
          </DialogDescription>
        </DialogHeader>
        <ArchiveValues item={item} path={archivePath(data, target)} />
        <p className="text-muted-foreground text-sm">
          留档移出现行目录及新引用候选，保留原号、原值与历史。还原后仍
          {group === "departments" ? "停用" : "停止新分配"}，不改变任何实际访问范围。
        </p>
        {!!reasons.length && (
          <p className="bg-muted rounded-md p-3 text-sm wrap-anywhere">
            暂不能{title} · {reasons.join("、")}
          </p>
        )}
        {blocked && (
          <p className="text-muted-foreground text-sm">当前只读。{readOnly && "请先处理未完成的草案或目录编辑。"}</p>
        )}
        {changed && <p role="alert">当前保留值与留档原件不一致，仅可核对。</p>}
        {!events && (
          <Pending
            error={history.error ?? (history.data !== undefined ? "目录留档状态待核对，请关闭后刷新目录。" : undefined)}
            reload={history.reload}
          />
        )}
        {writable && !confirming && (
          <label className="grid gap-2 text-sm" htmlFor={reasonId}>
            {title}原因（1 至 200 字）
            <Textarea
              data-edit-start=""
              id={reasonId}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="请填写本次原因，不含个人信息"
            />
            {reason && <span className="text-muted-foreground">已填 {[...input].length} 字（不计首尾空白）</span>}
          </label>
        )}
        {confirming && (
          <div className="bg-muted rounded-md p-3 text-sm wrap-anywhere whitespace-pre-wrap">
            {action === "archive" ? "现行 → 留档" : "留档 → 现行"} · 原目录 V{data.version} → V{data.version + 1}
            <p>
              {title}原因 · {input}
            </p>
          </div>
        )}
        {review && (
          <div role="alert" className="space-y-1 text-sm wrap-anywhere">
            <p>结果待核对 · {review.message}</p>
            {review.receipt && (
              <p>
                本次回执 · V{review.receipt.version} {title} · {timestamp(review.receipt.at)}
              </p>
            )}
            {review.latest && current && (
              <p>
                重读目录 · V{review.latest.version} · {current.archived ? "留档中" : "现行"}
              </p>
            )}
          </div>
        )}
        {events && <ArchiveTimeline events={review?.events ?? events} />}
        {discardDialog}
        <DialogFooter>
          <Button variant="outline" disabled={busy || (!!review && !review.checked)} onClick={dismiss}>
            {review ? "结束核对并更新目录" : "关闭"}
          </Button>
          {writable && confirming && (
            <Button variant="outline" disabled={busy} onClick={() => setConfirming(false)}>
              返回修改
            </Button>
          )}
          {writable && !confirming && (
            <Button disabled={!ready} onClick={() => setConfirming(true)}>
              核对{title}
            </Button>
          )}
          {writable && confirming && (
            <Button disabled={!ready} onClick={submitOrRead}>
              {busy ? "正在核对…" : `确认${title}`}
            </Button>
          )}
          {review && (
            <Button disabled={busy} onClick={submitOrRead}>
              {busy ? "正在重读…" : "仅重读核对"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
