import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MergeView } from "./merge-view";

const mockPush = vi.fn();
const mockRefresh = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockPush,
    refresh: mockRefresh,
  }),
}));

describe("T4.2 C8 MergeView", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    mockPush.mockReset();
    mockRefresh.mockReset();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("menampilkan pratinjau Di akun / Di HP ini / Hasil dan memanggil confirm dengan Idempotency-Key", async () => {
    const user = userEvent.setup();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              id: "intent-1",
              version: 1,
              expires_at: "2026-12-13T12:50:00Z",
              target_email: "andi@contoh.id",
              cards: [
                {
                  merchant_id: "m-1",
                  merchant_name: "Kopi Sela",
                  mode: "stamp_item",
                  source: 2,
                  target: 8,
                  result: 10,
                },
              ],
            },
            request_id: "req-1",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: { merged_count: 1, cards: [] },
            request_id: "req-2",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );

    globalThis.fetch = fetchMock;

    render(<MergeView intentId="intent-1" />);

    expect(
      await screen.findByRole("heading", { name: "Gabungkan kartu?" }),
    ).toBeInTheDocument();
    expect(screen.getByText("andi@contoh.id")).toBeInTheDocument();
    expect(screen.getByText("8 stamp")).toBeInTheDocument();
    expect(screen.getByText("2 stamp")).toBeInTheDocument();
    expect(screen.getByText("10 stamp")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Gabungkan kartu" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    const [confirmUrl, confirmInit] = fetchMock.mock.calls[1] as [
      string,
      RequestInit,
    ];
    expect(confirmUrl).toBe("/api/v1/wallet/merge-intents/intent-1/confirm");
    expect(confirmInit.method).toBe("POST");
    const headers = confirmInit.headers as Headers;
    expect(headers.get("Idempotency-Key")).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(JSON.parse(String(confirmInit.body))).toEqual({ version: 1 });
    expect(mockPush).toHaveBeenCalledWith("/wallet");
  });

  it("STALE_VERSION 409 memuat ulang pratinjau terbaru untuk persetujuan ulang", async () => {
    const user = userEvent.setup();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              id: "intent-2",
              version: 1,
              expires_at: "2026-12-13T12:50:00Z",
              target_email: "andi@contoh.id",
              cards: [
                {
                  merchant_id: "m-1",
                  merchant_name: "Kopi Sela",
                  mode: "stamp_item",
                  source: 2,
                  target: 8,
                  result: 10,
                },
              ],
            },
            request_id: "req-1",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              code: "STALE_VERSION",
              message: "Saldo kartu berubah.",
              retryable: false,
            },
            request_id: "req-2",
          }),
          { status: 409, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              id: "intent-2",
              version: 2,
              expires_at: "2026-12-13T12:50:00Z",
              target_email: "andi@contoh.id",
              cards: [
                {
                  merchant_id: "m-1",
                  merchant_name: "Kopi Sela",
                  mode: "stamp_item",
                  source: 3,
                  target: 8,
                  result: 11,
                },
              ],
            },
            request_id: "req-3",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );

    globalThis.fetch = fetchMock;

    render(<MergeView intentId="intent-2" />);

    await screen.findByRole("heading", { name: "Gabungkan kartu?" });
    await user.click(screen.getByRole("button", { name: "Gabungkan kartu" }));

    expect(await screen.findByText("11 stamp")).toBeInTheDocument();
    expect(
      screen.getByText(/Saldo kartu berubah selama peninjauan/i),
    ).toBeInTheDocument();
  });

  it("MERGE_EXPIRED 410 mengarahkan memulai ulang dari /account dan Kembali sebagai tamu membatalkan", async () => {
    const user = userEvent.setup();
    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: {
            code: "MERGE_EXPIRED",
            message: "Waktu penggabungan habis.",
            retryable: false,
          },
          request_id: "req-exp",
        }),
        { status: 410, headers: { "Content-Type": "application/json" } },
      ),
    );

    const { unmount } = render(<MergeView intentId="intent-exp" />);

    expect(
      await screen.findByRole("heading", { name: "Waktu penggabungan habis" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Mulai ulang di halaman akun" }),
    ).toHaveAttribute("href", "/account");

    unmount();

    const fetchCancel = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              id: "intent-3",
              version: 1,
              expires_at: "2026-12-13T12:50:00Z",
              target_email: "andi@contoh.id",
              cards: [
                {
                  merchant_id: "m-1",
                  merchant_name: "Kopi Sela",
                  mode: "points",
                  source: 10,
                  target: 20,
                  result: 30,
                },
              ],
            },
            request_id: "req-4",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: { state: "cancelled" },
            request_id: "req-5",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    globalThis.fetch = fetchCancel;

    render(<MergeView intentId="intent-3" />);
    await screen.findByRole("heading", { name: "Gabungkan kartu?" });
    await user.click(
      screen.getByRole("button", { name: "Kembali sebagai tamu" }),
    );

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith("/wallet");
    });
  });
});
