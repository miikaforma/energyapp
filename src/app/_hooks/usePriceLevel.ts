import { useCallback } from "react";
import { useSettingsStore } from "@energyapp/app/_stores/settings/settings";
import { DEFAULT_PRICE_THRESHOLDS, priceLevel, type PriceView } from "@energyapp/utils/spotPriceDay";

/** `priceLevel` with the colour limits from the user's settings. */
export default function usePriceLevel() {
  const thresholds = useSettingsStore((state) => state.settings.priceThresholds) ?? DEFAULT_PRICE_THRESHOLDS;
  return useCallback((value: number, view: PriceView) => priceLevel(value, view, thresholds), [thresholds]);
}
