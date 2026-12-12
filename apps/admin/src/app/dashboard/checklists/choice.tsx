import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export function Choice({
  label,
  value,
  options,
  onChange,
  disabled = false,
}: {
  label: string;
  value: string;
  options: [string, string][];
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger aria-label={label} className="max-w-full text-[0.8125rem]">
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper" className="max-w-[min(24rem,80vw)]">
        {options.map(([id, text]) => (
          <SelectItem key={id} value={id} className="[overflow-wrap:anywhere] whitespace-normal">
            {text}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
