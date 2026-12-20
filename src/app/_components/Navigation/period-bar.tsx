"use client";

import { Segmented } from "antd";
import { useMediaQuery } from "@mui/material";
import { type CSSProperties, type ReactNode } from "react";

export type BarOption = { value: string; label: string; short?: string; icon?: ReactNode };

/** The usual Finnish period labels, with the short ones for small phones. */
export const PERIOD = {
  year: { label: "Vuosi" },
  month: { label: "Kuukausi", short: "Kk" },
  day: { label: "Päivä", short: "Pv" },
  hour: { label: "Tunti" },
  min15: { label: "15 min" },
  min5: { label: "5 min" },
  custom: { label: "Mukautettu", short: "Oma" },
} satisfies Record<string, Omit<BarOption, "value">>;

/**
 * A segmented bar for choosing a period or a data type, as wide as its labels
 * (or, with `block`, as wide as its container). On screens 420 px or narrower
 * the options' short labels keep it on one line.
 *
 * `block` only where the container has a set width: the page layouts center
 * their navigation in a box that shrinks to its content, and a block bar there
 * squeezes its labels to "Datah…".
 */
export default function PeriodBar({
  options,
  value,
  onChange,
  style,
  block = false,
  scroll = false,
}: {
  options: BarOption[];
  value: string;
  onChange: (value: string) => void;
  style?: CSSProperties;
  block?: boolean;
  /**
   * For section tabs with many long names: on small screens the icon goes above
   * a small label (the short one if given), and the bar scrolls sideways if it
   * still doesn't fit.
   */
  scroll?: boolean;
}) {
  const narrow = useMediaQuery("(max-width:420px)");
  // Section tabs need more room than periods: stack them on every phone.
  const stacked = useMediaQuery("(max-width:600px)") && scroll;
  // The wrapper puts each bar on its own row; without `block` the bar itself is inline.
  return (
    <div
      style={{
        textAlign: "center",
        width: block || scroll ? "100%" : undefined,
        ...(scroll ? { overflowX: "auto", whiteSpace: "nowrap" } : {}),
      }}
    >
      <Segmented
        block={block}
        value={value}
        onChange={(next) => onChange(String(next))}
        options={options.map((option) => {
          const text = (narrow || stacked) && option.short ? option.short : option.label;
          if (stacked && option.icon) {
            return {
              value: option.value,
              label: (
                <div style={{ padding: "2px 0", lineHeight: 1.2 }}>
                  <div style={{ fontSize: 16 }}>{option.icon}</div>
                  <div style={{ fontSize: 11 }}>{text}</div>
                </div>
              ),
            };
          }
          return { value: option.value, label: text, icon: option.icon };
        })}
        style={{ marginBottom: 12, maxWidth: scroll ? "none" : "100%", ...style }}
      />
    </div>
  );
}
