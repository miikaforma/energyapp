import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";

// The Ruuvi device page's view and time range, remembered in this browser
// across devices and visits.

export type RuuviView = "dashboard" | "charts" | "daily";

type RuuviViewState = {
  view: RuuviView;
  hours: number;
  setView: (view: RuuviView) => void;
  setHours: (hours: number) => void;
};

export const useRuuviViewStore = create<RuuviViewState>()(
  persist(
    (set) => ({
      view: "dashboard",
      hours: 24,
      setView: (view) => set({ view }),
      setHours: (hours) => set({ hours }),
    }),
    {
      name: "ruuvi-view-storage",
      storage: createJSONStorage(() => localStorage),
    },
  ),
);
