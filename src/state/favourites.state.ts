import { StateCreator } from "zustand"

export interface FavouritesSlice {
  favouriteModules: string[]
  toggleFavourite: (moduleKey: string) => void
  /** Kept under "Swaps for you" on the Index Marketplace. */
  watchedModules: string[]
  toggleWatch: (moduleKey: string) => void
  /** Whether "Swaps for you" lists timetable modules too, or only watched ones. */
  swapsFromTimetable: boolean
  setSwapsFromTimetable: (on: boolean) => void
}

export const createFavouritesSlice: StateCreator<FavouritesSlice> = (set) => ({
  favouriteModules: [],
  toggleFavourite: (moduleKey) =>
    set((state) => ({
      favouriteModules: state.favouriteModules.includes(moduleKey)
        ? state.favouriteModules.filter((k) => k !== moduleKey)
        : [...state.favouriteModules, moduleKey]
    })),
  watchedModules: [],
  toggleWatch: (moduleKey) =>
    set((state) => ({
      watchedModules: state.watchedModules.includes(moduleKey)
        ? state.watchedModules.filter((k) => k !== moduleKey)
        : [...state.watchedModules, moduleKey]
    })),
  swapsFromTimetable: true,
  setSwapsFromTimetable: (on) => set({ swapsFromTimetable: on })
})
