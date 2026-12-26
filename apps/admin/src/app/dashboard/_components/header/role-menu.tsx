"use client";

import { useState } from "react";

import { cn } from "cn";
import { Check, ChevronDown, ChevronsUpDown, ClipboardCheck, HardHat, LogOut, UsersRound } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useSidebar } from "@/components/ui/sidebar";
import { logout } from "@/lib/api";
import { type Role, roles } from "@/lib/power";
import { stationOptions } from "@/lib/station-options";

import { useScope } from "../scope";
import styles from "../sidebar/sidebar.module.css";

const icons = { operator: HardHat, reviewer: ClipboardCheck, manager: UsersRound };

export function RoleMenu({ sidebar = false }: { sidebar?: boolean }) {
  const { username, actorId, role, stations, update } = useScope();
  const stationCount = stationOptions(stations).sites.length;
  const { setOpenMobile } = useSidebar();
  const [open, setOpen] = useState(false);
  const Icon = icons[role];
  const label = username ? `当前账号 ${username}，${roles[role].name}，账号菜单` : `切换角色，当前${roles[role].name}`;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          className={sidebar ? styles.account : "gap-1.5 px-1.5 text-[0.8125rem] max-[26rem]:w-8 max-[26rem]:px-0"}
          title={sidebar ? undefined : label}
          aria-label={sidebar ? `侧栏${label}` : label}
        >
          <span
            className={cn(
              "flex items-center justify-center rounded-full bg-blue-500/10 text-(--series-primary)",
              sidebar ? "size-8" : "size-6",
            )}
          >
            <Icon />
          </span>
          {sidebar ? (
            <span className={styles.identity}>
              <span className="truncate">{username ?? roles[role].name}</span>
              <span className="text-muted-foreground truncate text-xs">
                {username && `${roles[role].name} · `}已授权 {stationCount} 站
              </span>
            </span>
          ) : (
            <>
              {username && <span className="hidden max-w-28 truncate lg:block">{username}</span>}
              <span className="max-[26rem]:hidden">{roles[role].name}</span>
            </>
          )}
          <ChevronsUpDown
            className={cn("text-muted-foreground size-3.5", sidebar ? `${styles.long} ml-auto` : "max-[26rem]:hidden")}
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align={sidebar ? "start" : "end"}
        collisionPadding={8}
        className="w-72 max-w-[calc(100vw-1rem)] gap-1 p-1.5"
        aria-label={username ? "当前账号" : "切换演示角色"}
      >
        {username ? (
          <>
            <div className="border-b px-2 py-2">
              <p className="text-sm font-medium break-all">{username}</p>
              <p className="text-muted-foreground mt-1 text-xs">
                本机账号 · {roles[role].name} · 已授权 {stationCount} 站
              </p>
              {actorId && (
                <details className="group mt-2 text-xs">
                  <summary className="focus-visible:ring-ring flex cursor-pointer list-none items-center gap-1 rounded py-1 focus-visible:ring-2">
                    <span>操作人编号</span>
                    <span className="ml-auto font-mono">
                      {actorId.slice(0, 6)}…{actorId.slice(-4)}
                    </span>
                    <ChevronDown className="text-muted-foreground size-3.5 group-open:rotate-180" />
                  </summary>
                  <code className="bg-muted mt-1 block rounded px-2 py-1.5 break-all select-all">{actorId}</code>
                  <p className="text-muted-foreground mt-1">用于核对站内操作记录。</p>
                </details>
              )}
            </div>
            <Button
              type="button"
              variant="ghost"
              className="justify-start"
              onClick={() => {
                setOpen(false);
                setOpenMobile(false);
                void logout();
              }}
            >
              <LogOut />
              退出登录
            </Button>
          </>
        ) : (
          <>
            <div className="text-muted-foreground px-2 py-1.5 text-xs font-medium">演示角色 · 仅限本机模拟</div>
            {(Object.keys(roles) as Role[]).map((key) => {
              const Icon = icons[key];
              return (
                <button
                  type="button"
                  key={key}
                  className="hover:bg-muted flex items-center gap-3 rounded-lg p-2 text-left text-sm aria-pressed:bg-blue-500/10 aria-pressed:text-(--series-primary)"
                  aria-pressed={role === key}
                  onClick={() => {
                    setOpen(false);
                    setOpenMobile(false);
                    if (key !== role) {
                      toast.dismiss();
                      update({ role: key });
                    }
                  }}
                >
                  <Icon className="size-5 shrink-0" />
                  <span className="flex-1 font-medium">
                    {roles[key].name}
                    <span className="text-muted-foreground mt-0.5 block text-xs font-normal">
                      {roles[key].description}
                    </span>
                  </span>
                  {role === key && <Check className="size-4 shrink-0" />}
                </button>
              );
            })}
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}
