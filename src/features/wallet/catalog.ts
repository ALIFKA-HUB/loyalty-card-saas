import type { RewardKind } from "@/shared/client/program-types";

export interface RewardCatalogEntry {
  id: string;
  name: string;
  kind: RewardKind;
  cost: number;
  discount_idr: number | null;
  active: boolean;
  version: number;
}

export interface AvailableRewardItem extends RewardCatalogEntry {
  remaining: number;
}

export interface UpcomingRewardItem extends RewardCatalogEntry {
  shortfall: number;
}

export interface RewardGroups {
  available: AvailableRewardItem[];
  upcoming: UpcomingRewardItem[];
}

export function groupRewards<T extends RewardCatalogEntry>(
  balance: number,
  rewards: readonly T[],
): {
  available: (T & { remaining: number })[];
  upcoming: (T & { shortfall: number })[];
} {
  const safeBalance =
    Number.isSafeInteger(balance) && balance >= 0 ? balance : 0;

  const activeSorted = rewards
    .filter((reward) => reward.active)
    .slice()
    .sort((a, b) => a.cost - b.cost);

  const available: (T & { remaining: number })[] = [];
  const upcoming: (T & { shortfall: number })[] = [];

  for (const reward of activeSorted) {
    if (safeBalance >= reward.cost) {
      available.push({
        ...reward,
        remaining: safeBalance - reward.cost,
      });
    } else {
      upcoming.push({
        ...reward,
        shortfall: reward.cost - safeBalance,
      });
    }
  }

  return { available, upcoming };
}
