import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export type ChoiceOption = [value: string, text: string, detail?: string, searchText?: string];

export function Choice({
  label,
  value,
  options,
  onChange,
  disabled = false,
  fullWidth = false,
}: {
  label: string;
  value: string;
  options: ChoiceOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  fullWidth?: boolean;
}) {
  const selected = options.find(([id]) => id === value);
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger
        aria-label={label}
        aria-description={selected?.[2]}
        title={selected?.[2] ? `${selected[1]}\n${selected[2]}` : selected?.[1]}
        className={
          fullWidth
            ? "min-h-8 w-full min-w-0 text-left data-[size=default]:h-auto"
            : "max-w-[min(24rem,80vw,100%)] min-w-0 text-[0.8125rem]"
        }
      >
        <SelectValue>
          {selected && (
            <span className={fullWidth ? "wrap-anywhere whitespace-pre-wrap" : "truncate whitespace-pre"}>
              {selected[1]}
            </span>
          )}
        </SelectValue>
        {selected?.[2] && (
          <span className="text-muted-foreground shrink-0 font-mono text-xs">
            {value.length > 10 ? `…${value.slice(-8)}` : value}
          </span>
        )}
      </SelectTrigger>
      <SelectContent position="popper" className="max-w-[min(24rem,80vw)]">
        {options.map(([id, text, detail, searchText = text]) => (
          <SelectItem
            key={id}
            value={id}
            textValue={searchText}
            title={text}
            className="[overflow-wrap:anywhere] whitespace-pre-wrap"
          >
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
