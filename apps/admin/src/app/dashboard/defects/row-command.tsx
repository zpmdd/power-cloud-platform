import { DropdownMenu } from "radix-ui";

// 不可用的办理入口仍显示具体原因，键盘用户无需依赖悬停。
export function RowCommand({
  name,
  label,
  description,
  select,
}: {
  name: string;
  label: string;
  description: string;
  select?: () => void;
}) {
  return (
    <DropdownMenu.Item
      aria-label={label}
      aria-description={description}
      aria-haspopup="dialog"
      disabled={!select}
      onSelect={select}
      className="focus:bg-accent focus:text-accent-foreground data-disabled:text-muted-foreground max-w-64 cursor-pointer rounded-md px-3 py-2 text-sm wrap-anywhere outline-none data-disabled:cursor-default"
    >
      {name}
      {!select && <span className="mt-1 block text-[length:var(--work-note)]">{description}</span>}
    </DropdownMenu.Item>
  );
}
