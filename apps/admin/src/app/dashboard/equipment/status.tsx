import { CalendarClock, CircleAlert } from "lucide-react";

import { dueLabels, eventStatuses, type Incident, type Tool } from "./records";

export function EventStatus({ status }: { status: Incident["status"] }) {
  const color = {
    closed: "bg-muted text-muted-foreground",
    returned: "bg-destructive/10 text-destructive",
    submitted: "bg-amber-500/10 text-amber-800 dark:text-amber-300",
    evaluated: "bg-amber-500/10 text-amber-800 dark:text-amber-300",
    reported: "bg-primary/10 text-foreground",
    analyzed: "bg-primary/10 text-foreground",
    investigated: "bg-primary/10 text-foreground",
    planned: "bg-primary/10 text-foreground",
  };
  return (
    <span className={`inline-flex rounded-md px-2 py-1 text-xs font-medium ${color[status]}`}>
      {eventStatuses[status]}
    </span>
  );
}

export function CheckDue({ tool }: { tool: Tool }) {
  const { dueStatus, daysRemaining } = tool;
  if (dueStatus === "overdue" && daysRemaining !== null) {
    return (
      <span className="text-destructive inline-flex items-center gap-1 text-xs font-medium">
        <CircleAlert className="size-3.5" />
        逾期 {Math.abs(daysRemaining)} 天
      </span>
    );
  }
  if (dueStatus === "today" || dueStatus === "soon") {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-800 dark:text-amber-300">
        <CalendarClock className="size-3.5" />
        {dueStatus === "today" ? dueLabels.today : `还有 ${daysRemaining} 天到期`}
      </span>
    );
  }
  return <span className="text-muted-foreground text-xs">{dueLabels[dueStatus]}</span>;
}
