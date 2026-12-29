import styles from "../energy/energy.module.css";
import { DailyWork } from "./daily-work";

export const metadata = { title: "发电日报" };

export default function Page() {
  return (
    <div className={styles.page}>
      <DailyWork />
    </div>
  );
}
