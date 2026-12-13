import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CardDetailResponse } from "@/shared/client/wallet-types";
import { RewardConsentView } from "./reward-consent-view";
import { RewardsCatalogView } from "./rewards-catalog-view";

const mockPush = vi.fn();
const mockRefresh = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockPush,
    refresh: mockRefresh,
  }),
}));

const DETAIL_12: CardDetailResponse = {
  card: {
    id: "11111111-1111-4111-8111-111111111111",
    merchant_id: "22222222-2222-4222-8222-222222222222",
    merchant_name: "Kopi Sela",
    brand: {
      logo_path: null,
      logo_url: null,
      card_color: "#263A2E",
      foil: "sweep",
      stamp_icon: "cup",
    },
    mode: "stamp_item",
    balance: 12,
    state: "active",
    last_activity_at: "2026-12-13T08:00:00Z",
    next_reward: {
      id: "r-5",
      name: "Tambah Espresso",
      kind: "upgrade",
      cost: 5,
      discount_idr: null,
    },
    redeem_until: null,
  },
  rewards: [
    {
      id: "r-10",
      name: "Es Kopi Susu",
      kind: "product",
      cost: 10,
      discount_idr: null,
      active: true,
      version: 1,
    },
    {
      id: "r-5",
      name: "Tambah Espresso",
      kind: "upgrade",
      cost: 5,
      discount_idr: null,
      active: true,
      version: 1,
    },
    {
      id: "r-15",
      name: "Kopi dan Roti",
      kind: "product",
      cost: 15,
      discount_idr: null,
      active: true,
      version: 1,
    },
  ],
  terms: "1 stamp per minuman.",
  closing_outlet: null,
  redeem_until: null,
};

describe("T6.1 C5 RewardsCatalogView & C6 RewardConsentView", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    mockPush.mockReset();
    mockRefresh.mockReset();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("C5 availableFirst & guestMustVerify: mengurutkan 5 dan 10 di Bisa ditukar, 15 kurang 3 di Kumpulkan lagi, tamu diarahkan ke /account", () => {
    const { rerender } = render(
      <RewardsCatalogView detail={DETAIL_12} isGuest={false} />,
    );

    expect(screen.getByText("12 stamp")).toBeInTheDocument();
    expect(screen.getByText("Bisa ditukar")).toBeInTheDocument();
    expect(screen.getByText("Kumpulkan lagi")).toBeInTheDocument();
    expect(screen.getByText(/Kurang 3 stamp/i)).toBeInTheDocument();

    const links = screen.getAllByRole("link", {
      name: /Tambah Espresso|Es Kopi Susu/i,
    });
    expect(links[0]).toHaveAttribute(
      "href",
      `/wallet/${DETAIL_12.card.id}/rewards/r-5`,
    );
    expect(links[1]).toHaveAttribute(
      "href",
      `/wallet/${DETAIL_12.card.id}/rewards/r-10`,
    );

    rerender(<RewardsCatalogView detail={DETAIL_12} isGuest />);
    const guestRewardLink = screen.getByRole("link", {
      name: /Es Kopi Susu/i,
    });
    expect(guestRewardLink).toHaveAttribute(
      "href",
      `/account?next=${encodeURIComponent(`/wallet/${DETAIL_12.card.id}/rewards/r-10`)}`,
    );
  });

  it("C6 staleCostNeedsConsent: memperbarui harga menjadi 7 stamp dan meminta persetujuan ulang sebelum ke QR", async () => {
    const user = userEvent.setup();
    const updatedDetail: CardDetailResponse = {
      ...DETAIL_12,
      rewards: DETAIL_12.rewards.map((r) =>
        r.id === "r-5" ? { ...r, cost: 7, version: 2 } : r,
      ),
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ data: updatedDetail, request_id: "req-1" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ data: updatedDetail, request_id: "req-2" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    globalThis.fetch = fetchMock;

    render(
      <RewardConsentView
        initialDetail={DETAIL_12}
        rewardId="r-5"
        isGuest={false}
      />,
    );

    expect(screen.getByText("5 stamp")).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Buat QR penukaran" }),
    );

    expect(await screen.findByText("7 stamp")).toBeInTheDocument();
    expect(mockPush).not.toHaveBeenCalled();

    await user.click(
      screen.getByRole("button", { name: "Buat QR penukaran" }),
    );

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith(
        `/wallet/${DETAIL_12.card.id}/qr?purpose=redeem&reward_id=r-5&reward_version=2`,
      );
    });
  });
});
