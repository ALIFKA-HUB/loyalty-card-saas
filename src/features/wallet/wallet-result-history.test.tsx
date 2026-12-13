import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ScanStatus } from "@/shared/client/checkout-types";
import type { CardDetailResponse } from "@/shared/client/wallet-types";
import { WalletHistoryView } from "./wallet-history-view";
import { WalletResultView } from "./wallet-result-view";

const mockPush = vi.fn();
const mockRefresh = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockPush,
    refresh: mockRefresh,
  }),
}));

const DETAIL_STAMP: CardDetailResponse = {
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
      id: "33333333-3333-4333-8333-333333333333",
      name: "Es kopi susu",
      kind: "product",
      cost: 10,
      discount_idr: null,
    },
    redeem_until: null,
  },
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
  terms: "1 stamp per minuman.",
  closing_outlet: null,
  redeem_until: null,
};

describe("T5.2 C4 WalletResultView & C9 WalletHistoryView", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("C4 ringan: menampilkan +3 stamp, saldo akhir, tombol Selesai/Riwayat, dan Simpan dompet untuk tamu", () => {
    const scanStatus: ScanStatus = {
      id: "44444444-4444-4444-8444-444444444444",
      state: "committed",
      expires_at: "2026-12-13T08:01:30Z",
      claim_until: "2026-12-13T08:02:00Z",
      result: {
        transaction_id: "tx-1",
        kind: "sale",
        state: "committed",
        earned: 3,
        spent: 0,
        balance_before: 9,
        balance_after: 12,
        occurred_at: "2026-12-13T08:00:00Z",
        outlet_name: "Kemang",
        reward_name: null,
      },
    };

    render(
      <WalletResultView
        detail={DETAIL_STAMP}
        initialScanStatus={scanStatus}
        isGuest
      />,
    );

    expect(screen.getByRole("heading", { name: "+3 stamp" })).toBeInTheDocument();
    expect(screen.getByText("Es kopi susu bisa ditukar")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Selesai" })).toHaveAttribute(
      "href",
      "/wallet",
    );
    expect(screen.getByRole("link", { name: "Riwayat" })).toHaveAttribute(
      "href",
      `/wallet/${DETAIL_STAMP.card.id}/history`,
    );
    expect(
      screen.getByRole("link", { name: "Simpan dompet" }),
    ).toBeInTheDocument();
  });

  it("C4 ringan: perolehan 0 poin menjelaskan syarat minimum tanpa cap semu", () => {
    const scanStatus: ScanStatus = {
      id: "44444444-4444-4444-8444-444444444444",
      state: "committed",
      expires_at: "2026-12-13T08:01:30Z",
      claim_until: "2026-12-13T08:02:00Z",
      result: {
        transaction_id: "tx-zero",
        kind: "sale",
        state: "committed",
        earned: 0,
        spent: 0,
        balance_before: 0,
        balance_after: 0,
        occurred_at: "2026-12-13T08:00:00Z",
        outlet_name: "Cipete",
        reward_name: null,
      },
    };

    render(
      <WalletResultView
        detail={{
          ...DETAIL_STAMP,
          card: { ...DETAIL_STAMP.card, mode: "points", balance: 0 },
        }}
        initialScanStatus={scanStatus}
        isGuest={false}
      />,
    );

    expect(screen.getByRole("heading", { name: "0 poin" })).toBeInTheDocument();
    expect(
      screen.getByText(/Belanja ini belum mencapai syarat minimum perolehan poin/i),
    ).toBeInTheDocument();
  });

  it("C4 gabungan & redeem-only: memisahkan −10 untuk hadiah dan +2 dari pembelian secara terpisah", () => {
    const combinedScan: ScanStatus = {
      id: "44444444-4444-4444-8444-444444444444",
      state: "committed",
      expires_at: "2026-12-13T08:01:30Z",
      claim_until: "2026-12-13T08:02:00Z",
      result: {
        transaction_id: "tx-comb",
        kind: "sale",
        state: "committed",
        earned: 2,
        spent: 10,
        balance_before: 12,
        balance_after: 4,
        occurred_at: "2026-12-13T08:12:00Z",
        outlet_name: "Kemang",
        reward_name: "Es kopi susu",
      },
    };

    const { rerender } = render(
      <WalletResultView
        detail={DETAIL_STAMP}
        initialScanStatus={combinedScan}
        isGuest={false}
      />,
    );

    expect(screen.getByText("−10 untuk Es kopi susu")).toBeInTheDocument();
    expect(screen.getByText("+2 dari pembelian")).toBeInTheDocument();

    const redeemOnlyScan: ScanStatus = {
      ...combinedScan,
      result: {
        transaction_id: "tx-ro",
        kind: "claim",
        state: "committed",
        earned: 0,
        spent: 10,
        balance_before: 12,
        balance_after: 2,
        occurred_at: "2026-12-13T08:12:00Z",
        outlet_name: "Kemang",
        reward_name: "Es kopi susu",
      },
    };

    rerender(
      <WalletResultView
        detail={DETAIL_STAMP}
        initialScanStatus={redeemOnlyScan}
        isGuest={false}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "−10 stamp" }),
    ).toBeInTheDocument();
    expect(screen.getByText("−10 untuk Es kopi susu")).toBeInTheDocument();
    expect(screen.queryByText(/dari pembelian/i)).not.toBeInTheDocument();
  });

  it("C9 WalletHistoryView: menampilkan daftar transaksi dan state kosong ke Tampilkan QR", async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: [],
          next_cursor: null,
          request_id: "req-empty",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    render(<WalletHistoryView card={DETAIL_STAMP.card} />);

    expect(
      await screen.findByText("Belum ada riwayat transaksi"),
    ).toBeInTheDocument();
    const qrLinks = screen.getAllByRole("link", { name: "Tampilkan QR" });
    expect(qrLinks[0]).toHaveAttribute(
      "href",
      `/wallet/${DETAIL_STAMP.card.id}/qr`,
    );
  });
});
