export function RecordNumber({ label, value }: { label: string; value: string }) {
  return (
    <>
      <span className="whitespace-nowrap">{label}</span> <span className="break-all select-all">{value}</span>
    </>
  );
}
