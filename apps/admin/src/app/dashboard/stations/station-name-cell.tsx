export function StationNameCell({ value }: { value: string }) {
  const marker = "（虚构）";
  if (!value.endsWith(marker)) return <td>{value}</td>;
  return (
    <td aria-label={value}>
      {value.slice(0, -marker.length)}
      <span data-fiction="">{marker}</span>
    </td>
  );
}
