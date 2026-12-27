import { useEffect, useRef } from "react";

import { Eye } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

import { restoreButtonFocus } from "../_components/return-focus";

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
    <Tooltip>
      <TooltipTrigger asChild>
        <Button ref={button} size="icon-sm" variant="ghost" aria-label={`查看 ${label}`} onClick={onClick}>
          <Eye />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        查看
      </TooltipContent>
    </Tooltip>
  );
}
