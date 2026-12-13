import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Card,
  CardDetailResponse,
  WalletResponse,
} from "@/shared/client/wallet-types";
import { WalletQrView } from "./wallet-qr-view";
import { WalletView } from "./wallet-view";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    refresh: vi.fn(),
  }),
}));

vi.mock("@/shared/supabase/browser", () => ({
  createSupabaseBrowserClient: () => ({
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
    },
    realtime: {
      setAuth: vi.fn().mockResolvedValue(undefined),
    },
    channel: vi.fn(() => ({
      on: vi.fn().mockReturnThis(),
      subscribe: vi.fn().mockReturnThis(),
    })),
    removeChannel: vi.fn().mockResolvedValue("ok"),
  }),
}));

const CLOSING_CARD: Card = {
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
  balance: 10,
  state: "closing",
  last_activity_at: "2026-12-13T05:00:00Z",
  next_reward: {
    id: "33333333-3333-4333-8333-333333333333",
    name: "Es kopi susu",
    kind: "product",
    cost: 10,
    discount_idr: null,
  },
  redeem_until: "2027-01-12T12:00:00Z",
  closing_outlet: {
    id: "44444444-4444-4444-8444-444444444444",
    name: "Cabang Cipete",
  },
};

const ARCHIVED_CARD: Card = {
  ...CLOSING_CARD,
  id: "55555555-5555-4555-8555-555555555555",
  merchant_name: "Teh Rona",
  state: "archived",
  balance: 35,
  mode: "points",
};

describe("T8.3 UI Dompet penutupan & arsip", () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });

  it("WalletView: kartu closing mengarahkan ke Lihat hadiah & arsip hanya menyediakan Lihat riwayat", () => {
    const wallet: WalletResponse = {
      is_guest: false,
      cards: [CLOSING_CARD],
      archived: [ARCHIVED_CARD],
    };

    render(
      <WalletView isAuthenticated={true} mergedWallet={false} wallet={wallet} />,
    );

    expect(
      screen.getByText(/Masa penutupan: kumpulkan saldo baru sudah ditutup/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Lokasi penukaran: Cabang Cipete/)).toBeInTheDocument();

    const rewardsLink = screen.getByRole("link", {
      name: "Lihat hadiah Kopi Sela",
    });
    expect(rewardsLink).toHaveAttribute(
      "href",
      `/wallet/${CLOSING_CARD.id}/rewards`,
    );

    const archivedHistoryLink = screen.getByRole("link", {
      name: "Lihat riwayat Teh Rona",
    });
    expect(archivedHistoryLink).toHaveAttribute(
      "href",
      `/wallet/${ARCHIVED_CARD.id}/history`,
    );

    expect(
      screen.queryByRole("link", { name: /Tampilkan QR/i }),
    ).not.toBeInTheDocument();
  });

  it("WalletQrView: memblokir penerbitan QR earn saat closing dan mengarahkan ke Lihat hadiah", () => {
    const detail: CardDetailResponse = {
      card: CLOSING_CARD,
      rewards: [
        {
          id: "33333333-3333-4333-8333-333333333333",
          name: "Es kopi susu",
          kind: "product",
          cost: 10,
          discount_idr: null,
          active: true,
          version: 1,
        },
      ],
      terms: "Berlaku.",
      closing_outlet: CLOSING_CARD.closing_outlet ?? null,
      redeem_until: CLOSING_CARD.redeem_until,
    };

    render(
      <WalletQrView
        detail={detail}
        initialActiveScan={null}
        redeemTarget={null}
      />,
    );

    expect(
      screen.getByText("Perolehan saldo sudah ditutup"),
    ).toBeInTheDocument();
    expect(screen.getByText(/di Cabang Cipete/)).toBeInTheDocument();
    const rewardLinks = screen.getAllByRole("link", { name: "Lihat hadiah" });
    expect(rewardLinks.length).toBeGreaterThan(0);
    expect(rewardLinks[0]).toHaveAttribute(
      "href",
      `/wallet/${CLOSING_CARD.id}/rewards`,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
