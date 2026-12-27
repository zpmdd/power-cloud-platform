import { type ReactNode, useLayoutEffect, useRef } from "react";

import { X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { Task } from "@/lib/power";

import { workTag, workTitle } from "./work-task";

type Props = {
  listTitle: string;
  tabs: Task[];
  current?: Task;
  locked: boolean;
  title: (task: Task) => string;
  select: (id: string) => void;
  close: (id: string) => void;
  list: ReactNode;
  detail: ReactNode;
};

export function WorkTabs({ listTitle, tabs, current, locked, title, select, close, list, detail }: Props) {
  const active = useRef<HTMLButtonElement>(null);
  const id = current?.id;
  useLayoutEffect(() => {
    if (id) active.current?.focus();
  }, [id]);

  return (
    <Tabs
      value={id ? `#${id}` : "list"}
      activationMode="manual"
      className="min-w-0 gap-3"
      onValueChange={(value) => {
        if (!locked) select(value === "list" ? "" : value.slice(1));
      }}
    >
      {tabs.length > 0 && (
        <TabsList
          aria-label="巡检任务页签"
          className="max-w-full justify-start gap-1 overflow-x-auto group-data-horizontal/tabs:h-auto"
        >
          <TabsTrigger ref={id ? undefined : active} value="list" disabled={locked}>
            {listTitle}
          </TabsTrigger>
          {tabs.map((task) => {
            const label = [title(task), workTag(task), `#${task.id}`].filter(Boolean).join(" · ");
            return (
              <div key={task.id} className="flex shrink-0 items-center">
                <TabsTrigger
                  ref={id === task.id ? active : undefined}
                  value={`#${task.id}`}
                  className="max-w-64 wrap-anywhere whitespace-normal"
                  title={`${label} · ${workTitle(task)}`}
                  disabled={locked && id !== task.id}
                >
                  {label}
                </TabsTrigger>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`关闭${label}`}
                  disabled={locked}
                  onClick={() => {
                    if (task.id !== id) active.current?.focus();
                    close(task.id);
                  }}
                >
                  <X />
                </Button>
              </div>
            );
          })}
        </TabsList>
      )}
      <TabsContent value="list" forceMount hidden={!!current} className="min-w-0">
        {list}
      </TabsContent>
      {current && (
        <TabsContent value={`#${current.id}`} className="panel min-w-0 overflow-hidden">
          <div className="space-y-1 border-b p-4 wrap-anywhere">
            <h2 className="panel-title">
              {title(current)} · {workTitle(current)}
            </h2>
            <p className="text-muted-foreground text-xs">
              #{current.id} · V{current.version}
            </p>
          </div>
          {detail}
          <div className="flex justify-center border-t p-4">
            <Button variant="outline" disabled={locked} onClick={() => close(current.id)}>
              关闭
            </Button>
          </div>
        </TabsContent>
      )}
    </Tabs>
  );
}
