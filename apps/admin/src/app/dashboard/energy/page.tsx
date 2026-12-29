import { EnergyReport } from "./_components/energy-report";
import styles from "./energy.module.css";

export const metadata = { title: "月度对账" };

export default function Page() {
  return (
    <div className={styles.page}>
      <EnergyReport />
    </div>
  );
}
