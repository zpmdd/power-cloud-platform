"use client";

import { useState } from "react";

import { Check, ChevronDown, ClipboardCheck, HardHat, LogOut, UsersRound } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { logout } from "@/lib/api";
import { type Role, roles } from "@/lib/power";
import { stationOptions } from "@/lib/station-options";

import { useScope } from "../scope";

const icons = { operator: HardHat, reviewer: ClipboardCheck, manager: UsersRound };

export function RoleMenu() {
  const { username, actorId, role, stations, update } = useScope();
  const stationCount = stationOptions(stations).sites.length;
  const [open, setOpen] = useState(false);
  const Icon = icons[role];
  const label = username ? `当前账号 ${username}，${roles[role].name}，账号菜单` : `切换角色，当前${roles[role].name}`;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" className="workbench-account" title={label} aria-label={label}>
          <Icon aria-hidden="true" className="text-primary" />
          {username && <span className="workbench-name truncate">{username}</span>}
          <span className="workbench-role">{roles[role].name}</span>
          <ChevronDown aria-hidden="true" className="workbench-role text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        collisionPadding={8}
        className="max-h-(--radix-popover-content-available-height) w-72 max-w-[calc(100vw-1rem)] gap-1 overflow-y-auto overscroll-contain p-1.5 wrap-anywhere"
        aria-label={username ? "当前账号" : "切换演示角色"}
      >
        {username ? (
          <>
            <div className="border-b px-2 py-2">
              <p className="text-sm font-medium break-all">{username}</p>
              <p className="text-muted-foreground mt-1 text-[length:var(--work-label)]">
                本机账号 · {roles[role].name} · 已授权 {stationCount} 站
              </p>
              {actorId && (
                <details className="group mt-2 text-[length:var(--work-label)]">
                  <summary className="focus-visible:ring-ring flex cursor-pointer list-none items-center gap-1 rounded py-1 focus-visible:ring-2">
                    <span>操作人业务编号</span>
                    <span className="ml-auto font-mono">
                      {actorId.slice(0, 6)}…{actorId.slice(-4)}
                    </span>
                    <ChevronDown className="text-muted-foreground size-3.5 group-open:rotate-180" />
                  </summary>
                  <code className="bg-muted mt-1 block rounded px-2 py-1.5 break-all select-all">{actorId}</code>
                </details>
              )}
            </div>
            <Button
              type="button"
              variant="ghost"
              className="justify-start"
              onClick={() => {
                setOpen(false);
                void logout();
              }}
            >
              <LogOut />
              退出登录
            </Button>
          </>
        ) : (
          <>
            <div className="text-muted-foreground px-2 py-1.5 font-medium text-[length:var(--work-label)]">
              本机演示角色 · 已授权 {stationCount} 站
            </div>
            {(Object.keys(roles) as Role[]).map((key) => {
              const Icon = icons[key];
              return (
                <button
                  type="button"
                  key={key}
                  className="hover:bg-muted focus-visible:outline-ring aria-pressed:text-primary flex items-center gap-3 rounded-lg p-2 text-left text-sm focus-visible:outline-2 aria-pressed:bg-(--row-selected)"
                  aria-pressed={role === key}
                  onClick={() => {
                    setOpen(false);
                    if (key !== role) {
                      toast.dismiss();
                      update({ role: key });
                    }
                  }}
                >
                  <Icon className="size-5 shrink-0" />
                  <span className="flex-1 font-medium">
                    {roles[key].name}
                    <span className="text-muted-foreground mt-0.5 block font-normal text-[length:var(--work-label)]">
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
