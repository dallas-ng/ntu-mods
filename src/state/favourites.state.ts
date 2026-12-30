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

const toggled = (keys: string[], key: string) =>
  keys.includes(key) ? keys.filter((k) => k !== key) : [...keys, key]

export const createFavouritesSlice: StateCreator<FavouritesSlice> = (set) => ({
  favouriteModules: [],
  toggleFavourite: (moduleKey) =>
    set((state) => ({
      favouriteModules: toggled(state.favouriteModules, moduleKey)
    })),
  watchedModules: [],
  toggleWatch: (moduleKey) =>
    set((state) => ({
      watchedModules: toggled(state.watchedModules, moduleKey)
    })),
  swapsFromTimetable: true,
  setSwapsFromTimetable: (on) => set({ swapsFromTimetable: on })
})
