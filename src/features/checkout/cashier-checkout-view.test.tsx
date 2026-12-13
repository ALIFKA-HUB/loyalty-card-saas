import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CashierClaimedScanDetail } from "@/shared/client/checkout-types";
import { CashierCheckoutView } from "./cashier-checkout-view";

const mockPush = vi.fn();
const mockRefresh = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockPush,
    refresh: mockRefresh,
  }),
}));

const CLAIMED_STAMP_ITEM: CashierClaimedScanDetail = {
  id: "44444444-4444-4444-8444-444444444444",
  state: "claimed",
  purpose: "earn",
  mode: "stamp_item",
  step_idr: null,
  reward: null,
  balance: 9,
  claim_until: "2099-12-13T12:00:00Z",
  outlet_id: "55555555-5555-4555-8555-555555555555",
  outlet_name: "Kemang",
  merchant_id: "22222222-2222-4222-8222-222222222222",
  merchant_name: "Kopi Sela",
};

describe("T5.2 K2 CashierCheckoutView", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    mockPush.mockReset();
    mockRefresh.mockReset();
    window.sessionStorage.clear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("menampilkan pratinjau 9 + 3 = 12 stamp dan mengirim payload SPEC + Idempotency-Key", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: {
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
          request_id: "req-1",
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      ),
    );
    globalThis.fetch = fetchMock;

    render(<CashierCheckoutView claimed={CLAIMED_STAMP_ITEM} />);

    await user.type(screen.getByLabelText("Nomor struk"), "kmg-001");
    const itemsInput = screen.getByLabelText("Jumlah item berbayar");
    await user.clear(itemsInput);
    await user.type(itemsInput, "3");

    expect(screen.getByText("9 + 3 = 12 stamp")).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Konfirmasi transaksi" }),
    );

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/v1/transactions");
    expect(init.method).toBe("POST");
    const headers = init.headers as Headers;
    expect(headers.get("Idempotency-Key")).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(JSON.parse(String(init.body))).toEqual({
      scan_id: CLAIMED_STAMP_ITEM.id,
      receipt: "KMG-001",
      purchase: { eligible_items: 3 },
    });
    expect(mockPush).toHaveBeenCalledWith(
      `/cashier/${CLAIMED_STAMP_ITEM.id}/done?outlet=${encodeURIComponent(CLAIMED_STAMP_ITEM.outlet_id)}`,
    );
  });

  it("STATUS_UNKNOWN memaksa Cek status dahulu lalu mengirim ulang dengan Idempotency-Key sama", async () => {
    const user = userEvent.setup();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              code: "STATUS_UNKNOWN",
              message: "Batas waktu habis.",
              retryable: true,
            },
            request_id: "req-1",
          }),
          { status: 503, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              id: CLAIMED_STAMP_ITEM.id,
              state: "claimed",
              expires_at: "2099-12-13T12:00:00Z",
              claim_until: "2099-12-13T12:00:00Z",
              result: null,
            },
            request_id: "req-2",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              transaction_id: "tx-2",
              kind: "sale",
              state: "committed",
              earned: 1,
              spent: 0,
              balance_before: 9,
              balance_after: 10,
              occurred_at: "2026-12-13T08:00:00Z",
              outlet_name: "Kemang",
              reward_name: null,
            },
            request_id: "req-3",
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        ),
      );
    globalThis.fetch = fetchMock;

    render(<CashierCheckoutView claimed={CLAIMED_STAMP_ITEM} />);

    await user.type(screen.getByLabelText("Nomor struk"), "KMG-002");
    await user.click(
      screen.getByRole("button", { name: "Konfirmasi transaksi" }),
    );

    const checkBtn = await screen.findByRole("button", { name: "Cek status" });
    expect(
      screen.queryByRole("button", { name: "Konfirmasi transaksi" }),
    ).not.toBeInTheDocument();

    await user.click(checkBtn);

    const resendBtn = await screen.findByRole("button", {
      name: "Kirim ulang transaksi",
    });
    await user.click(resendBtn);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    const key1 = (
      (fetchMock.mock.calls[0] as [string, RequestInit])[1].headers as Headers
    ).get("Idempotency-Key");
    const key2 = (
      (fetchMock.mock.calls[2] as [string, RequestInit])[1].headers as Headers
    ).get("Idempotency-Key");
    expect(key1).toBeTruthy();
    expect(key2).toBe(key1);
  });

  it("RECEIPT_DUPLICATE menampilkan pesan khusus periksa riwayat", async () => {
    const user = userEvent.setup();
    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: {
            code: "RECEIPT_DUPLICATE",
            message: "Struk sudah tercatat.",
            retryable: false,
          },
          request_id: "req-dup",
        }),
        { status: 409, headers: { "Content-Type": "application/json" } },
      ),
    );

    render(<CashierCheckoutView claimed={CLAIMED_STAMP_ITEM} />);

    await user.type(screen.getByLabelText("Nomor struk"), "KMG-001");
    await user.click(
      screen.getByRole("button", { name: "Konfirmasi transaksi" }),
    );

    expect(
      await screen.findByText(
        "Struk ini sudah tercatat. Periksa riwayat sebelum melanjutkan.",
      ),
    ).toBeInTheDocument();
  });
});
