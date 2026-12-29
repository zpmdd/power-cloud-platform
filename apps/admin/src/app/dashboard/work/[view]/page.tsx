import { notFound } from "next/navigation";

import { businessHref, findBusiness } from "../../_components/workspace/business";
import { pageFor } from "../../_components/workspace/navigation";
import { BusinessBody } from "../business-body";

const modules = {
  home: () => import("../home"),
  organization: () => import("../../organization/page"),
  assets: () => import("../../assets/page"),
  knowledge: () => import("../../knowledge/page"),
  stations: () => import("../../stations/page"),
  devices: () => import("../../devices/page"),
  terminals: () => import("../../terminals/page"),
  daily: () => import("../../daily/page"),
  metering: () => import("../../metering/page"),
  assessments: () => import("../../assessments/page"),
  production: () => import("../../production/page"),
  standards: () => import("../../standards/page"),
  plans: () => import("../../plans/page"),
  tasks: () => import("../../tasks/page"),
  defects: () => import("../../defects/page"),
  reports: () => import("../../reports/page"),
  records: () => import("../../records/page"),
  inspections: () => import("../../inspections/page"),
  safety: () => import("../../safety/page"),
  training: () => import("../../training/page"),
  equipment: () => import("../../equipment/page"),
  tickets: () => import("../../tickets/page"),
  checklists: () => import("../../checklists/page"),
};

type Props = { params: Promise<{ view: string }> };

export async function generateMetadata({ params }: Props) {
  const entry = findBusiness((await params).view);
  return { title: entry && pageFor(businessHref(entry.key))?.title };
}

export default async function BusinessPage({ params }: Props) {
  const entry = findBusiness((await params).view);
  if (!entry) notFound();
  const { default: Page } = await modules[entry.section]();
  return (
    <BusinessBody key={entry.key} view={entry.key}>
      <Page />
    </BusinessBody>
  );
}
