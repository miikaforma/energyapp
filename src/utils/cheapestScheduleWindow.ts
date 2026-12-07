import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";

dayjs.extend(utc);
dayjs.extend(timezone);

type PriceSlot = {
  time: { valueOf(): number };
  price: number;
};

/**
 * The night (22:00–07:00 Helsinki time) that is in progress or comes next.
 * Before 07:00 the night that started yesterday evening is still ongoing,
 * so it is returned instead of the following one.
 */
export function getNextNightRange(now: number) {
  const zone = "Europe/Helsinki";
  const localNow = dayjs(now).tz(zone);
  const today = localNow.format("YYYY-MM-DD");
  const nightHasEnded = !localNow.isBefore(dayjs.tz(`${today} 07:00`, zone));
  const date = nightHasEnded
    ? today
    : dayjs(today).subtract(1, "day").format("YYYY-MM-DD");
  const nextDate = dayjs(date).add(1, "day").format("YYYY-MM-DD");
  return {
    start: dayjs.tz(`${date} 22:00`, zone).valueOf(),
    end: dayjs.tz(`${nextDate} 07:00`, zone).valueOf(),
  };
}

export function hasCompleteNightPrices<T extends PriceSlot>(
  slots: T[],
  start: number,
  end: number,
  now: number,
): boolean {
  const intervalMs = 15 * 60 * 1000;
  const first = Math.max(start, (Math.floor(now / intervalMs) + 1) * intervalMs);
  const times = new Set(slots.map((slot) => slot.time.valueOf()));
  for (let time = first; time < end; time += intervalMs) {
    if (!times.has(time)) return false;
  }
  return first < end;
}

export function getCheapestScheduleWindow<T extends PriceSlot>(
  slots: T[],
  hours: 1 | 2 | 3,
): T[] {
  const sorted = [...slots].sort((first, second) => first.time.valueOf() - second.time.valueOf());
  const slotCount = hours * 4;
  const intervalMs = 15 * 60 * 1000;
  let cheapest: T[] = [];
  let cheapestTotal = Infinity;

  for (let start = 0; start + slotCount <= sorted.length; start++) {
    const window = sorted.slice(start, start + slotCount);
    if (window.some((slot, index) =>
      index > 0 && slot.time.valueOf() - window[index - 1]!.time.valueOf() !== intervalMs,
    )) continue;

    const total = window.reduce((sum, slot) => sum + slot.price, 0);
    if (total < cheapestTotal) {
      cheapest = window;
      cheapestTotal = total;
    }
  }

  return cheapest;
}

export function getCheapestScheduleWithMinimumHourBlocks<T extends PriceSlot>(
  slots: T[],
  hours: 2 | 3 | 4,
): T[] {
  const slotCount = hours * 4;
  const uniqueSlots = [...new Map(slots.map((slot) => [slot.time.valueOf(), slot])).values()];
  const sorted = uniqueSlots.sort((first, second) => first.time.valueOf() - second.time.valueOf());
  type State = { selected: T[]; total: number; run: number };
  let states = new Map<string, State>([["0:0", { selected: [], total: 0, run: 0 }]]);

  for (let index = 0; index < sorted.length; index++) {
    const slot = sorted[index]!;
    const adjacent = index > 0 && slot.time.valueOf() - sorted[index - 1]!.time.valueOf() === 15 * 60 * 1000;
    const next = new Map<string, State>();
    const add = (state: State) => {
      const key = `${state.selected.length}:${state.run}`;
      const previous = next.get(key);
      if (!previous || state.total < previous.total || (
        state.total === previous.total && state.selected.some((selected, position) => {
          const difference = selected.time.valueOf() - previous.selected[position]!.time.valueOf();
          return difference < 0 && state.selected.slice(0, position).every(
            (earlier, earlierPosition) => earlier.time.valueOf() === previous.selected[earlierPosition]!.time.valueOf(),
          );
        })
      )) next.set(key, state);
    };

    for (const state of states.values()) {
      if (state.run === 0 || state.run === 4) {
        add({ ...state, run: 0 });
      }
      if (state.selected.length < slotCount && (adjacent || state.run === 0 || state.run === 4)) {
        add({
          selected: [...state.selected, slot],
          total: state.total + slot.price,
          run: adjacent && state.run > 0 ? Math.min(4, state.run + 1) : 1,
        });
      }
    }
    states = next;
  }

  const completed = [states.get(`${slotCount}:0`), states.get(`${slotCount}:4`)].filter(
    (state): state is State => state !== undefined,
  );
  return completed.sort((first, second) => first.total - second.total)[0]?.selected ?? [];
}