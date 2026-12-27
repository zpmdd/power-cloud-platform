import { departmentMembers, movedTree, namedId } from "./department-model";
import {
  type Access,
  actionNames,
  ancestry,
  type Department,
  type DepartmentPreview,
  type Directory,
} from "./organization";

function path(rows: Department[], id: string) {
  const row = rows.find((d) => d.id === id);
  return row ? [...ancestry(rows, row), id].map((key) => namedId(rows, key)).join(" / ") : id;
}

function MoveImpact({ data, before, after }: { data: Directory; before: Department; after: Department }) {
  const { rows, children } = movedTree(data, after);
  const original = departmentMembers(data);
  const proposed = departmentMembers({ ...data, departments: rows });
  const people = data.users.filter((user) => original.get(before.id)?.has(user.id));
  const ancestors = new Set([...ancestry(data.departments, before), ...ancestry(rows, after)]);
  return (
    <div className="bg-muted/40 space-y-1.5 rounded-lg border p-3">
      <h3 className="font-medium">
        整支移动 · 含 {children.length} 个下级，涉及 {people.length} 人
      </h3>
      {children.length > 0 && <p>随迁下级 · {children.map((d) => namedId(rows, d.id)).join("、")}</p>}
      {[...ancestors].map((id) => {
        const from = original.get(id)?.size;
        const to = proposed.get(id)?.size;
        if (from === to && id !== before.parentId && id !== after.parentId) return null;
        return (
          <p key={id}>
            {namedId(rows, id)} · 成员 {from} → {to} 人
          </p>
        );
      })}
      {people.length > 0 && (
        <details>
          <summary className="cursor-pointer text-(--series-primary)">主兼职路径变化 · 同一人员只计一次</summary>
          {people.map((user) => (
            <div key={user.id} className="mt-2 border-t pt-2">
              <p className="font-medium">
                {namedId(data.users, user.id)}
                {!user.enabled && " · 已停用"}
              </p>
              {[user.primaryDepartmentId, ...user.otherDepartmentIds].map((id) => {
                const oldPath = path(data.departments, id);
                const newPath = path(rows, id);
                return (
                  <p key={id}>
                    {user.primaryDepartmentId === id ? "主部门" : "兼职"} · {oldPath}
                    {oldPath !== newPath ? ` → ${newPath}` : "（不变）"}
                  </p>
                );
              })}
            </div>
          ))}
        </details>
      )}
    </div>
  );
}

function AccessDetails({ data, access }: { data: Directory; access: Access }) {
  return (
    <>
      <p>来源 · {access.sourceIds.map((id) => namedId(data.departments, id)).join("、") || "无"}</p>
      <p>匹配角色 · {access.roleIds.map((id) => namedId(data.roles, id)).join("、") || "无"}</p>
      <p>
        预计动作（{access.permissions.length}） · {actionNames(data, access.permissions)}
      </p>
      {access.reason && <p>原因 · {access.reason}</p>}
    </>
  );
}

export function DepartmentImpact({ data, trial }: { data: Directory; trial: DepartmentPreview }) {
  const { before, after, users } = trial;
  const proposed = { ...data, departments: data.departments.map((row) => (row.id === after.id ? after : row)) };
  return (
    <div className="space-y-3 text-xs leading-5 wrap-anywhere">
      <div className="grid gap-2 sm:grid-cols-2">
        {[before, after].map((item, index) => (
          <section key={index ? "after" : "before"} className="space-y-1 rounded-lg border p-3">
            <h3 className="font-medium">{index ? "拟调整后" : "调整前"}</h3>
            {item ? (
              <>
                <p className="whitespace-pre-wrap">
                  {item.name}（{item.id}）
                </p>
                <p>
                  {item.code} · {item.kind} · {item.enabled ? "启用" : "停用"}
                </p>
                <p>上级 · {item.parentId && namedId(data.departments, item.parentId)}</p>
                {data.departmentSorting && <p>同级排序 · {item.sort ?? "未设置"}</p>}
              </>
            ) : (
              <p>本站尚无此部门，试算不占用编号。</p>
            )}
          </section>
        ))}
      </div>
      {before && before.parentId !== after.parentId && <MoveImpact data={data} before={before} after={after} />}
      <section className="space-y-2">
        <h3 className="font-medium">
          按{data.draft ? "已保存授权草案" : "样例基准"}试算 · {users.length} 人有变化
        </h3>
        {!users.length && <p>没有档案的授权来源、匹配角色、预计动作或原因发生变化。</p>}
        {users.map((row) => (
          <div key={row.userId} className="space-y-1.5 rounded-lg border p-3">
            <p className="font-medium">
              {namedId(data.users, row.userId)} · 新增 {row.addedPermissions.length} 项，移除{" "}
              {row.removedPermissions.length} 项
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              <div>
                <p className="text-muted-foreground">调整前</p>
                <AccessDetails data={data} access={row.before} />
              </div>
              <div>
                <p className="text-muted-foreground">调整后</p>
                <AccessDetails data={proposed} access={row.after} />
              </div>
            </div>
            {row.pending && <p>个人提议待确认，未参与试算。</p>}
          </div>
        ))}
      </section>
      <p className="text-muted-foreground">仅保存本站虚构部门树。人员归属编号和授权方案保持不变，不发布权限。</p>
    </div>
  );
}
