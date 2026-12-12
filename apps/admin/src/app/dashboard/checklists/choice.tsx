import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export type ChoiceOption = [value: string, text: string, detail?: string];

export function Choice({
  label,
  value,
  options,
  onChange,
  disabled = false,
}: {
  label: string;
  value: string;
  options: ChoiceOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const selected = options.find(([id]) => id === value);
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger
        aria-label={label}
        aria-description={selected?.[2]}
        title={selected?.[2] ? `${selected[1]}\n${selected[2]}` : undefined}
        className="max-w-[min(24rem,80vw,100%)] min-w-0 text-[0.8125rem]"
      >
        <SelectValue>{selected?.[2] ? <span className="truncate">{selected[1]}</span> : undefined}</SelectValue>
        {selected?.[2] && (
          <span className="text-muted-foreground shrink-0 font-mono text-xs">
            {value.length > 10 ? `…${value.slice(-8)}` : value}
          </span>
        )}
      </SelectTrigger>
      <SelectContent position="popper" className="max-w-[min(24rem,80vw)]">
        {options.map(([id, text, detail]) => (
          <SelectItem key={id} value={id} textValue={text} className="[overflow-wrap:anywhere] whitespace-normal">
            {detail ? (
              <span className="min-w-0 space-y-1 py-1">
                <span className="block font-medium">{text}</span>
                <span className="text-muted-foreground block text-xs leading-5 whitespace-pre-line">{detail}</span>
              </span>
            ) : (
              text
            )}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
