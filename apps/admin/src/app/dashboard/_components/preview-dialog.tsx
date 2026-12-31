"use client";

import { type ReactNode, useState } from "react";

import { Maximize, Minimize, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";

type Props = { title: string; actions?: ReactNode; children: ReactNode; onClose: () => void };

export function PreviewDialog({ title, actions, children, onClose }: Props) {
  const [expanded, setExpanded] = useState(false);
  const label = expanded ? "还原预览窗" : "放大预览窗";
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        className={`grid-rows-[auto_minmax(0,1fr)] gap-2 overflow-hidden p-3 ${
          expanded ? "h-dvh w-full rounded-none sm:max-w-full" : "h-[82dvh] sm:max-w-4xl"
        }`}
      >
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <DialogTitle className="max-h-[25dvh] flex-[1_1_10em] overflow-y-auto">{title}</DialogTitle>
          <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1">
            {actions}
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              title={label}
              aria-label={label}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? <Minimize /> : <Maximize />}
            </Button>
            <DialogClose asChild>
              <Button type="button" size="icon-sm" variant="ghost" title="关闭预览" aria-label="关闭对话框">
                <X aria-hidden />
              </Button>
            </DialogClose>
          </div>
        </div>
        <div className="bg-muted min-h-0 min-w-0 overflow-auto overscroll-contain rounded-md">{children}</div>
      </DialogContent>
    </Dialog>
  );
}
