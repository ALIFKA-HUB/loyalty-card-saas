import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActiveCardScan } from "@/shared/client/checkout-types";
import type { CardDetailResponse } from "@/shared/client/wallet-types";
import { WalletQrView } from "./wallet-qr-view";

const mockPush = vi.fn();
const mockRefresh = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockPush,
    refresh: mockRefresh,
  }),
}));

const mockChannel = {
  on: vi.fn().mockReturnThis(),
  subscribe: vi.fn().mockReturnThis(),
};

vi.mock("@/shared/supabase/browser", () => ({
  createSupabaseBrowserClient: () => ({
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
    },
    realtime: {
      setAuth: vi.fn().mockResolvedValue(undefined),
    },
    channel: vi.fn(() => mockChannel),
    removeChannel: vi.fn().mockResolvedValue("ok"),
  }),
}));

function makeDetail(balance: number): CardDetailResponse {
  return {
    card: {
      id: "11111111-1111-4111-8111-111111111111",
      merchant_id: "22222222-2222-4222-8222-222222222222",
      merchant_name: "Kopi Sela",
      brand: {
        logo_path: null,
        logo_url: null,
        card_color: "#211F1B",
        foil: "sweep",
        stamp_icon: "cup",
      },
      mode: "stamp_item",
      balance,
      state: "active",
      last_activity_at: "2026-12-13T05:00:00Z",
      next_reward: {
        id: "33333333-3333-4333-8333-333333333333",
        name: "Es Kopi Susu",
        kind: "product",
        cost: 10,
        discount_idr: null,
      },
      redeem_until: null,
    },
    rewards: [
      {
        id: "33333333-3333-4333-8333-333333333333",
        name: "Es Kopi Susu",
        kind: "product",
        cost: 10,
        discount_idr: null,
        active: true,
        version: 1,
      },
    ],
    terms: "1 stamp per minuman berbayar.",
    closing_outlet: null,
    redeem_until: null,
  };
}

const ACTIVE_CLAIMED_SCAN: ActiveCardScan = {
  id: "44444444-4444-4444-8444-444444444444",
  state: "claimed",
  expires_at: "2099-12-13T06:01:30Z",
  claim_until: "2099-12-13T06:02:00Z",
};

describe("T5.1 C3 WalletQrView regression", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    mockPush.mockReset();
    mockRefresh.mockReset();
    mockChannel.on.mockClear();
    mockChannel.subscribe.mockClear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("ariaLiveExcludesCountdown: aria-live='polite' wraps claimed status without ticking countdown text", () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            id: ACTIVE_CLAIMED_SCAN.id,
            state: "claimed",
            expires_at: ACTIVE_CLAIMED_SCAN.expires_at,
            claim_until: ACTIVE_CLAIMED_SCAN.claim_until,
            result: null,
          },
          request_id: "req-1",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const { container } = render(
      <WalletQrView
        detail={makeDetail(2)}
        initialActiveScan={ACTIVE_CLAIMED_SCAN}
      />,
    );

    const statusHeading = screen.getByText("Kasir sedang memeriksa struk");
    expect(statusHeading).toBeInTheDocument();

    const liveRegion = statusHeading.closest('[aria-live="polite"]');
    expect(liveRegion).not.toBeNull();
    expect(liveRegion?.textContent).toContain("Kasir sedang memeriksa struk");
    expect(liveRegion?.textContent).not.toContain("Batas waktu pemeriksaan");
    expect(liveRegion?.textContent).not.toMatch(/\b\d{2}:\d{2}\b/);

    // Pastikan tidak ada aria-live lain yang membungkus hitung mundur detik
    const allLiveRegions = Array.from(
      container.querySelectorAll("[aria-live]"),
    );
    for (const region of allLiveRegions) {
      expect(region.textContent).not.toContain("Batas waktu pemeriksaan");
    }

    expect(screen.getByText(/Batas waktu pemeriksaan/)).toBeInTheDocument();
  });

  it("claimedToCommittedRefreshKeepsResult: keeps Transaksi selesai after router.refresh() without re-issuing a QR", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            id: ACTIVE_CLAIMED_SCAN.id,
            state: "committed",
            expires_at: ACTIVE_CLAIMED_SCAN.expires_at,
            claim_until: ACTIVE_CLAIMED_SCAN.claim_until,
            result: null,
          },
          request_id: "req-committed",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    globalThis.fetch = fetchMock;

    const { rerender } = render(
      <WalletQrView
        detail={makeDetail(2)}
        initialActiveScan={ACTIVE_CLAIMED_SCAN}
      />,
    );

    expect(
      screen.getByText("Kasir sedang memeriksa struk"),
    ).toBeInTheDocument();

    // Picu pembacaan status scan saat tab aktif kembali
    fireEvent(window, new Event("focus"));

    expect(
      await screen.findByText("Transaksi selesai"),
    ).toBeInTheDocument();
    expect(mockRefresh).toHaveBeenCalledTimes(1);

    // Simulasikan Next.js router.refresh() dengan detail saldo terbaru dan initialActiveScan={null}
    rerender(<WalletQrView detail={makeDetail(3)} initialActiveScan={null} />);

    await waitFor(() => {
      expect(screen.getByText("3 stamp")).toBeInTheDocument();
    });
    expect(screen.getByText("Transaksi selesai")).toBeInTheDocument();

    const postIssueCalls = fetchMock.mock.calls.filter(([url, init]) => {
      const requestUrl = String(url);
      const method = (init as RequestInit | undefined)?.method ?? "GET";
      return (
        requestUrl.endsWith("/api/v1/scan-sessions") &&
        method.toUpperCase() === "POST"
      );
    });
    expect(postIssueCalls).toHaveLength(0);
  });
});
