"use client";

import { type ReactNode, useState } from "react";

import { Maximize, Minimize } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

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
        aria-describedby={undefined}
        className={`grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)] gap-2 overflow-hidden p-3 ${
          expanded ? "h-dvh max-w-full rounded-none sm:max-w-full" : "h-[82dvh] sm:max-w-4xl"
        }`}
      >
        <div className="flex items-center gap-2 pr-8">
          <DialogTitle className="min-w-0 flex-1 truncate" title={title}>
            {title}
          </DialogTitle>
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
        </div>
        <div className="overflow-auto overscroll-contain rounded-md bg-muted">{children}</div>
      </DialogContent>
    </Dialog>
  );
}
