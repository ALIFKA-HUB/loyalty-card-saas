import { describe, expect, it } from "vitest";
import {
  groupRewards,
  type RewardCatalogEntry,
} from "@/features/wallet/catalog";

function makeReward(
  overrides: Partial<RewardCatalogEntry> & { id: string; name: string; cost: number },
): RewardCatalogEntry {
  return {
    kind: "product",
    discount_idr: null,
    active: true,
    version: 1,
    ...overrides,
  };
}

describe("T6.1 groupRewards", () => {
  it("availableFirst: places cost 5 and 10 in available (sorted asc) and 15 with shortfall 3 in upcoming for balance 12", () => {
    const rewards: RewardCatalogEntry[] = [
      makeReward({ id: "r-20", name: "Kopi Literan", cost: 20 }),
      makeReward({ id: "r-10", name: "Es Kopi Susu", cost: 10 }),
      makeReward({ id: "r-15", name: "Kopi dan Roti", cost: 15 }),
      makeReward({ id: "r-5", name: "Tambah Espresso", cost: 5 }),
      makeReward({ id: "r-inactive", name: "Nonaktif", cost: 2, active: false }),
    ];

    const groups = groupRewards(12, rewards);

    expect(groups.available.map((item) => ({
      id: item.id,
      cost: item.cost,
      remaining: item.remaining,
    }))).toEqual([
      { id: "r-5", cost: 5, remaining: 7 },
      { id: "r-10", cost: 10, remaining: 2 },
    ]);

    expect(groups.upcoming.map((item) => ({
      id: item.id,
      cost: item.cost,
      shortfall: item.shortfall,
    }))).toEqual([
      { id: "r-15", cost: 15, shortfall: 3 },
      { id: "r-20", cost: 20, shortfall: 8 },
    ]);
  });

  it("treats exact balance == cost as available with remaining 0 and handles empty/zero balance", () => {
    const rewards: RewardCatalogEntry[] = [
      makeReward({ id: "r-12", name: "Paket Pas", cost: 12 }),
    ];

    const exact = groupRewards(12, rewards);
    expect(exact.available).toHaveLength(1);
    expect(exact.available[0]?.remaining).toBe(0);
    expect(exact.upcoming).toHaveLength(0);

    const zero = groupRewards(0, rewards);
    expect(zero.available).toHaveLength(0);
    expect(zero.upcoming).toHaveLength(1);
    expect(zero.upcoming[0]?.shortfall).toBe(12);

    const empty = groupRewards(12, []);
    expect(empty).toEqual({ available: [], upcoming: [] });
  });
});
