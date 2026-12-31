import { CornerUpLeft } from "lucide-react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

import { type Hazard, type Inspection, today } from "./safety";

export function ReturnReason({ hazard }: { hazard: Hazard }) {
  if (hazard.status !== "returned") return null;
  const returned = hazard.history.findLast((entry) => entry.action === "return");
  if (!returned) return null;
  return (
    <div className="bg-destructive/5 text-destructive min-w-0 space-y-1 rounded-lg p-3 text-[0.8125rem] [overflow-wrap:anywhere]">
      <h3 className="flex items-center gap-2 font-medium">
        <CornerUpLeft className="size-4" />
        退回原因
      </h3>
      <p className="whitespace-pre-wrap">{returned.note}</p>
    </div>
  );
}

export function PlanFields({ plan, project = "" }: { plan?: Inspection; project?: string }) {
  return (
    <>
      <div className="min-w-0 space-y-2">
        <Label htmlFor="safety-project">项目部（选填）</Label>
        <Input id="safety-project" name="project" defaultValue={plan?.project ?? project} maxLength={1000} />
      </div>
      <div className="min-w-0 space-y-2">
        <Label htmlFor="safety-unit">检查单位</Label>
        <Input id="safety-unit" name="unit" defaultValue={plan?.unit} required maxLength={1000} />
      </div>
      <div className="min-w-0 space-y-2">
        <Label htmlFor="safety-inspector">检查人（选填）</Label>
        <Input id="safety-inspector" name="inspector" defaultValue={plan?.inspector ?? ""} maxLength={1000} />
      </div>
      <div className="min-w-0 space-y-2">
        <Label htmlFor="safety-plan">计划检查日期</Label>
        <Input
          id="safety-plan"
          name="plannedDate"
          type="date"
          defaultValue={plan?.plannedDate ?? today()}
          min="1000-01-01"
          max="9999-12-31"
          required
        />
      </div>
      <div className="min-w-0 space-y-2 sm:col-span-2">
        <Label htmlFor="safety-content">检查内容</Label>
        <Textarea
          className="min-h-24"
          id="safety-content"
          name="content"
          defaultValue={plan?.content}
          required
          maxLength={1000}
        />
      </div>
    </>
  );
}

export function AssignmentFields({
  owner,
  due,
  changeDue,
  foundDate,
}: {
  owner?: string;
  due: string;
  changeDue: (value: string) => void;
  foundDate: string;
}) {
  const badDate = Boolean(due && foundDate && due < foundDate);
  return (
    <>
      <div className="min-w-0 space-y-2">
        <Label htmlFor="safety-owner">整改责任人</Label>
        <Input id="safety-owner" name="owner" defaultValue={owner} required maxLength={1000} />
      </div>
      <div className="min-w-0 space-y-2">
        <Label htmlFor="safety-due">整改期限</Label>
        <Input
          id="safety-due"
          name="dueDate"
          type="date"
          min={foundDate || "1000-01-01"}
          max="9999-12-31"
          required
          value={due}
          aria-invalid={badDate}
          aria-describedby={badDate ? "safety-due-error" : undefined}
          onChange={(event) => changeDue(event.target.value)}
        />
        {badDate && (
          <p id="safety-due-error" role="alert" className="text-destructive text-sm">
            整改期限不能早于发现日期。
          </p>
        )}
      </div>
    </>
  );
}
