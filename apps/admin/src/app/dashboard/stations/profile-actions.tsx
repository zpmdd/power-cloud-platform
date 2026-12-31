import { Button } from "@/components/ui/button";

import type { SiteProfile } from "./profile";

export type ProfileTarget = { id: string; readOnly: boolean; trigger: HTMLButtonElement };

export function ProfileActions({
  profile,
  editable,
  manageTrial = false,
  open,
}: {
  profile: SiteProfile;
  editable: boolean;
  manageTrial?: boolean;
  open: (target: ProfileTarget) => void;
}) {
  const edit = manageTrial ? "修改与启停" : "修改";
  return (
    <div className="flex flex-wrap items-center gap-1">
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="text-primary"
        aria-haspopup="dialog"
        aria-label={manageTrial ? `查看档案 · ${profile.name}` : `查看${profile.name}档案详情`}
        onClick={(event) => open({ id: profile.stationId, readOnly: true, trigger: event.currentTarget })}
      >
        {manageTrial ? "查看档案" : "档案详情"}
      </Button>
      {editable && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-haspopup="dialog"
          aria-label={manageTrial ? `${edit} · ${profile.name}` : `修改${profile.name}档案`}
          onClick={(event) => open({ id: profile.stationId, readOnly: false, trigger: event.currentTarget })}
        >
          {edit}
        </Button>
      )}
    </div>
  );
}
