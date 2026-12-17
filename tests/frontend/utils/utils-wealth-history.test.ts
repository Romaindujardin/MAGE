import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MAX_WEALTH_SNAPSHOTS,
  buildWealthChartSeries,
  filterWealthHistory,
  getWealthHistory,
  recordWealthSnapshot,
  type WealthSnapshot,
} from "../../../src/utils/wealthHistory";

const iso = (date: Date) => date.toISOString();

describe("wealthHistory", () => {
  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("retourne un historique vide pour un nom vide ou absent", () => {
    expect(getWealthHistory("")).toEqual([]);
    expect(getWealthHistory("Romain")).toEqual([]);
  });

  it("tolère un stockage corrompu ou un format invalide", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    localStorage.setItem("wealth_history_Romain", "{bad json");
    expect(getWealthHistory("Romain")).toEqual([]);
    expect(errorSpy).toHaveBeenCalled();

    localStorage.setItem("wealth_history_Romain", JSON.stringify({ v: 1 }));
    expect(getWealthHistory("Romain")).toEqual([]);
  });

  it("filtre les relevés invalides et trie par date croissante", () => {
    localStorage.setItem(
      "wealth_history_Romain",
      JSON.stringify([
        { t: "2025-01-03T10:00:00.000Z", v: 300 },
        { t: "pas une date", v: 100 },
        { t: "2025-01-01T10:00:00.000Z", v: "100" },
        { t: "2025-01-02T10:00:00.000Z", v: "abc" },
        { t: "2025-01-04T10:00:00.000Z", v: "NaN" },
        { t: "2025-01-02T10:00:00.000Z", v: 200 },
      ]),
    );
    expect(getWealthHistory("Romain")).toEqual([
      { t: "2025-01-01T10:00:00.000Z", v: 100 },
      { t: "2025-01-02T10:00:00.000Z", v: 200 },
      { t: "2025-01-03T10:00:00.000Z", v: 300 },
    ]);
  });

  it("enregistre un relevé et met à jour celui du même jour", () => {
    const day1 = new Date("2025-01-10T08:00:00.000Z");
    const sameDay = new Date("2025-01-10T18:00:00.000Z");
    const day2 = new Date("2025-01-11T09:00:00.000Z");

    recordWealthSnapshot("Romain", 1000, day1);
    const updated = recordWealthSnapshot("Romain", 1250, sameDay);
    expect(updated).toEqual([{ t: iso(sameDay), v: 1250 }]);

    const next = recordWealthSnapshot("Romain", 1300, day2);
    expect(next).toHaveLength(2);
    expect(next[1]).toEqual({ t: iso(day2), v: 1300 });
  });

  it("ignore les valeurs invalides ou non positives", () => {
    const now = new Date("2025-01-10T08:00:00.000Z");
    expect(recordWealthSnapshot("Romain", 0, now)).toEqual([]);
    expect(recordWealthSnapshot("Romain", -100, now)).toEqual([]);
    expect(recordWealthSnapshot("Romain", Number.NaN, now)).toEqual([]);
    expect(recordWealthSnapshot("Romain", Number.POSITIVE_INFINITY, now)).toEqual(
      [],
    );
    expect(recordWealthSnapshot("", 1000, now)).toEqual([]);
    expect(localStorage.getItem("wealth_history_Romain")).toBeNull();
  });

  it("conserve au maximum MAX_WEALTH_SNAPSHOTS relevés", () => {
    const base = new Date("2023-01-01T12:00:00.000Z").getTime();
    const existing: WealthSnapshot[] = Array.from(
      { length: MAX_WEALTH_SNAPSHOTS },
      (_, index) => ({
        t: new Date(base + index * 24 * 3600 * 1000).toISOString(),
        v: index + 1,
      }),
    );
    localStorage.setItem("wealth_history_Romain", JSON.stringify(existing));
    const nextTime = new Date(base + MAX_WEALTH_SNAPSHOTS * 24 * 3600 * 1000);
    const result = recordWealthSnapshot("Romain", 9999, nextTime);
    expect(result).toHaveLength(MAX_WEALTH_SNAPSHOTS);
    expect(result[0].v).toBe(2);
    expect(result[result.length - 1].v).toBe(9999);
  });

  it("filtre l'historique selon les périodes 1J, 7J, 1M, 1A, YTD et ALL", () => {
    const now = new Date("2025-06-15T12:00:00.000Z");
    const hoursAgo = (h: number) =>
      new Date(now.getTime() - h * 3600 * 1000).toISOString();
    const history: WealthSnapshot[] = [
      { t: "2024-05-01T12:00:00.000Z", v: 1 },
      { t: "2024-08-01T12:00:00.000Z", v: 2 },
      { t: "2025-03-01T12:00:00.000Z", v: 3 },
      { t: "2025-05-25T12:00:00.000Z", v: 4 },
      { t: hoursAgo(72), v: 5 },
      { t: hoursAgo(12), v: 6 },
    ];
    const values = (period: Parameters<typeof filterWealthHistory>[1]) =>
      filterWealthHistory(history, period, now).map((p) => p.v);

    expect(values("1J")).toEqual([6]);
    expect(values("7J")).toEqual([5, 6]);
    expect(values("1M")).toEqual([4, 5, 6]);
    expect(values("1A")).toEqual([2, 3, 4, 5, 6]);
    expect(values("YTD")).toEqual([3, 4, 5, 6]);
    expect(values("ALL")).toEqual([1, 2, 3, 4, 5, 6]);
    expect(filterWealthHistory(history, "ALL", now)).toBe(history);
  });

  it("retourne une série vide sans relevé", () => {
    expect(buildWealthChartSeries([], "1M")).toEqual([]);
  });

  it("trace une ligne plate avec un seul relevé", () => {
    const now = new Date(2025, 5, 15, 12);
    const t = new Date(2025, 5, 10, 12).toISOString();
    const series = buildWealthChartSeries([{ t, v: 5000 }], "1M", now);
    expect(series).toHaveLength(2);
    expect(series[0].balance).toBe(5000);
    expect(series[1].balance).toBe(5000);
    expect(typeof series[0].dateLabel).toBe("string");

    const allSeries = buildWealthChartSeries([{ t, v: 5000 }], "ALL", now);
    expect(allSeries).toHaveLength(2);
    expect(allSeries.every((p) => p.balance === 5000)).toBe(true);
  });

  it("trace tous les points filtrés pour plusieurs relevés", () => {
    const now = new Date("2025-06-15T12:00:00.000Z");
    const history: WealthSnapshot[] = [
      { t: "2025-01-01T12:00:00.000Z", v: 100 },
      { t: "2025-06-01T12:00:00.000Z", v: 200 },
      { t: "2025-06-10T12:00:00.000Z", v: 300 },
    ];
    const series = buildWealthChartSeries(history, "1M", now);
    expect(series).toHaveLength(2);
    expect(series.map((p) => p.balance)).toEqual([200, 300]);
    expect(series[0].dateLabel.length).toBeGreaterThan(0);

    const oneDay = buildWealthChartSeries(history, "1J", now);
    expect(oneDay).toEqual([]);
  });
});
