"use client";

import { useState } from "react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { roles } from "@/lib/power";

import { PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { Departments, Menus, Roles } from "./catalog";
import { Grants } from "./grants";
import { History } from "./history";
import type { Directory } from "./organization";
import { Users } from "./users";

export default function Page() {
  const { station, role } = useStation();
  const resource = useResource<Directory>(role, stationPath(station.id, "organization"));
  const [tab, setTab] = useState("users");
  const [department, setDepartment] = useState("");
  const [menuRole, setMenuRole] = useState("all");
  const { data, reload, replace } = resource;
  const [drafting, setDrafting] = useState(false);
  function refresh() {
    setDrafting(false);
    reload();
  }
  return (
    <div className="space-y-5">
      <PageHeading
        title="组织与授权"
        reload={refresh}
        detail={
          <>
            {station.name} · 当前角色为{roles[role].name}
            {role !== "operator" && "（只读）"} · 虚构档案与草案不改变实际访问权限
          </>
        }
      >
        {data && <span className="text-muted-foreground text-xs tabular-nums">本站版本 V{data.version}</span>}
      </PageHeading>
      {!data && <Pending {...resource} />}
      {data && !data.departments.length && <Empty>本站暂无组织档案</Empty>}
      {data && data.departments.length > 0 && (
        <Tabs value={tab} onValueChange={setTab} className="min-w-0 gap-4">
          <div className="overflow-x-auto border-b">
            <TabsList variant="line" aria-label="组织与授权" className="mb-0.5 gap-3">
              <TabsTrigger value="users">用户管理</TabsTrigger>
              <TabsTrigger value="roles">角色管理</TabsTrigger>
              <TabsTrigger value="menus">菜单管理</TabsTrigger>
              <TabsTrigger value="departments">部门管理</TabsTrigger>
              <TabsTrigger value="grants">
                电站授权{drafting && <span className="text-xs text-(--series-primary)">未保存</span>}
              </TabsTrigger>
              <TabsTrigger value="history">调整历史</TabsTrigger>
            </TabsList>
          </div>
          <TabsContent value="users" className="min-w-0">
            <Users data={data} save={replace} refresh={refresh} department={department} select={setDepartment} />
          </TabsContent>
          <TabsContent value="roles" className="min-w-0">
            <Roles
              data={data}
              save={replace}
              refresh={refresh}
              inspect={(id) => {
                setMenuRole(id);
                setTab("menus");
              }}
            />
          </TabsContent>
          <TabsContent value="menus" className="min-w-0">
            <Menus data={data} selected={menuRole} select={setMenuRole} />
          </TabsContent>
          <TabsContent value="departments" className="min-w-0">
            <Departments
              data={data}
              inspect={(id) => {
                setDepartment(id);
                setTab("users");
              }}
            />
          </TabsContent>
          <TabsContent value="grants" forceMount className="min-w-0 data-[state=inactive]:hidden">
            <Grants data={data} save={replace} refresh={refresh} onEdit={setDrafting} />
          </TabsContent>
          <TabsContent value="history" className="min-w-0">
            <History key={data.version} data={data} />
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}
