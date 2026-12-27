import { useEffect, useRef } from "react";

import { Eye } from "lucide-react";

import { Button } from "@/components/ui/button";

import { restoreButtonFocus } from "../_components/return-focus";
import { ViewHint } from "../_components/view-hint";

export function MeteringViewButton({
  label,
  viewing,
  onClick,
}: {
  label: string;
  viewing: boolean;
  onClick: () => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!viewing) return;
    const trigger = button.current;
    return () => restoreButtonFocus(trigger);
  }, [viewing]);

  return (
    <ViewHint sideOffset={4}>
      <Button ref={button} size="icon-sm" variant="ghost" aria-label={`查看 ${label}`} onClick={onClick}>
        <Eye />
      </Button>
    </ViewHint>
  );
}
