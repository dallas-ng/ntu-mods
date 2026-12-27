"use client"

import type { AllModule } from "@/types/mods"
import { modulesFile } from "@/lib/data-files"

import { useDataFile } from "./use-data-file"

const NONE: AllModule[] = []

/** Every course on the site, empty until loaded or on failure. */
export function useAllModules() {
  const { data, isLoading } = useDataFile(modulesFile)
  return { modules: data ?? NONE, isLoading }
}
