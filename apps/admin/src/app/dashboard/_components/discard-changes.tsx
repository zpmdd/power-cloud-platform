"use client";

import { useCallback, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export function useBeforeUnload(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
}

/** 仅在可能丢失编辑内容时调用。正常保存完成后由表单直接关闭。 */
export function useDiscardChanges(dirty: boolean, message = "继续操作会丢失尚未保存的修改。") {
  const [pending, setPending] = useState<{ proceed: () => void } | null>(null);
  useBeforeUnload(dirty);
  const confirmDiscard = useCallback(
    (proceed: () => void) => {
      if (!dirty) {
        proceed();
        return;
      }
      setPending((action) => action ?? { proceed });
    },
    [dirty],
  );
  const cancel = () => setPending(null);
  const discardDialog = pending && (
    <Dialog open onOpenChange={(open) => !open && cancel()}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>确认放弃当前操作？</DialogTitle>
          <DialogDescription className="[overflow-wrap:anywhere]">{message}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={cancel}>
            继续编辑
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={() => {
              cancel();
              pending.proceed();
            }}
          >
            放弃并继续
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
  return { confirmDiscard, discardDialog };
}
