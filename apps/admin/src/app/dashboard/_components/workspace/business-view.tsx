"use client";

import { createContext, useContext } from "react";

import type { BusinessView } from "./business";

export const BusinessContext = createContext<BusinessView | undefined>(undefined);

export function useBusinessView() {
  return useContext(BusinessContext);
}
