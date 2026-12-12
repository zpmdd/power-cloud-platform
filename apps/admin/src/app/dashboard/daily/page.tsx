import { EnergyReport } from "../energy/_components/energy-report";

export const metadata = { title: "生产日报" };

export default function Page() {
  return <EnergyReport daily />;
}
