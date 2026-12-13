import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";

// The metering point chosen on the consumption (AG01) and production (AG02)
// pages (#53). A stale choice (e.g. another household's) falls back to the
// household's first point on the server.

type MeteringPointState = {
  selected: { AG01?: string; AG02?: string };
  select: (type: "AG01" | "AG02", ean: string) => void;
};

export const useMeteringPointStore = create<MeteringPointState>()(
  persist(
    (set) => ({
      selected: {},
      select: (type, ean) => set((state) => ({ selected: { ...state.selected, [type]: ean } })),
    }),
    {
      name: "metering-point-storage",
      storage: createJSONStorage(() => localStorage),
    },
  ),
);
