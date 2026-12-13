import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminCasesView } from "@/features/operations/admin-cases-view";
import { OwnerTransactionsView } from "@/features/operations/owner-transactions-view";

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const OWNER_MERCHANT_ID = "11111111-1111-4111-8111-111111111111";
const OUTLET_ID = "22222222-2222-4222-8222-222222222222";
const PROGRAM_ID = "33333333-3333-4333-8333-333333333333";
const TX_ID = "44444444-4444-4444-8444-444444444444";
const CASE_ID = "55555555-5555-4555-8555-555555555555";
const SCAN_ID = "66666666-6666-4666-8666-666666666666";

describe("T8.1 UI M7 (/owner/transactions) & A3 (/admin/cases)", () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });

  it("OwnerTransactionsView: merender state kosong dengan tombol Reset filter", async () => {
    fetchMock.mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/v1/merchants") {
        return jsonResponse({
          data: [
            {
              id: OWNER_MERCHANT_ID,
              name: "Kopi Sela",
              slug: "kopi-sela",
              state: "active",
              role: "owner",
            },
          ],
          request_id: "req-1",
        });
      }
      if (url === `/api/v1/merchants/${OWNER_MERCHANT_ID}`) {
        return jsonResponse({
          data: {
            id: OWNER_MERCHANT_ID,
            name: "Kopi Sela",
            slug: "kopi-sela",
            state: "active",
            program_id: PROGRAM_ID,
            outlets: [
              {
                id: OUTLET_ID,
                merchant_id: OWNER_MERCHANT_ID,
                name: "Cabang Dago",
                timezone: "Asia/Jakarta",
                state: "active",
              },
            ],
            staff: [],
            invitations: [],
          },
          request_id: "req-2",
        });
      }
      if (url === `/api/v1/programs/${PROGRAM_ID}`) {
        return jsonResponse({
          data: {
            id: PROGRAM_ID,
            merchant_id: OWNER_MERCHANT_ID,
            merchant_name: "Kopi Sela",
            merchant_slug: "kopi-sela",
            merchant_state: "active",
            mode: "stamp_item",
            step_idr: null,
            terms: "Berlaku.",
            brand: {
              logo_path: null,
              logo_url: null,
              card_color: "#263A2E",
              foil: "sweep",
              stamp_icon: "cup",
            },
            published_at: "2026-12-01T00:00:00Z",
            locked_at: "2026-12-01T00:00:00Z",
            version: 1,
            rewards: [],
            active_outlet_count: 1,
            join_url: "http://localhost:3000/join/kopi-sela",
          },
          request_id: "req-3",
        });
      }
      if (url.startsWith(`/api/v1/merchants/${OWNER_MERCHANT_ID}/transactions`)) {
        return jsonResponse({
          data: [],
          next_cursor: null,
          request_id: "req-4",
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(
      <OwnerTransactionsView
        accessStatus="authorized"
        userEmail="pemilik@kopisela.id"
      />,
    );

    expect(
      await screen.findByText("Tidak ada transaksi ditemukan"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Reset filter" }),
    ).toBeInTheDocument();
  });

  it("OwnerTransactionsView: pembatalan transaksi 202 menampilkan case_id & mengirim Idempotency-Key", async () => {
    const user = userEvent.setup();
    let reverseHeaders: HeadersInit | undefined;
    let reverseBody = "";

    fetchMock.mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/v1/merchants") {
        return jsonResponse({
          data: [
            {
              id: OWNER_MERCHANT_ID,
              name: "Kopi Sela",
              slug: "kopi-sela",
              state: "active",
              role: "owner",
            },
          ],
          request_id: "req-1",
        });
      }
      if (url === `/api/v1/merchants/${OWNER_MERCHANT_ID}`) {
        return jsonResponse({
          data: {
            id: OWNER_MERCHANT_ID,
            name: "Kopi Sela",
            slug: "kopi-sela",
            state: "active",
            program_id: PROGRAM_ID,
            outlets: [
              {
                id: OUTLET_ID,
                merchant_id: OWNER_MERCHANT_ID,
                name: "Cabang Dago",
                timezone: "Asia/Jakarta",
                state: "active",
              },
            ],
            staff: [],
            invitations: [],
          },
          request_id: "req-2",
        });
      }
      if (url === `/api/v1/programs/${PROGRAM_ID}`) {
        return jsonResponse({
          data: {
            id: PROGRAM_ID,
            merchant_id: OWNER_MERCHANT_ID,
            merchant_name: "Kopi Sela",
            merchant_slug: "kopi-sela",
            merchant_state: "active",
            mode: "stamp_item",
            step_idr: null,
            terms: "Berlaku.",
            brand: {
              logo_path: null,
              logo_url: null,
              card_color: "#263A2E",
              foil: "sweep",
              stamp_icon: "cup",
            },
            published_at: "2026-12-01T00:00:00Z",
            locked_at: "2026-12-01T00:00:00Z",
            version: 1,
            rewards: [],
            active_outlet_count: 1,
            join_url: "http://localhost:3000/join/kopi-sela",
          },
          request_id: "req-3",
        });
      }
      if (url.startsWith(`/api/v1/merchants/${OWNER_MERCHANT_ID}/transactions`)) {
        return jsonResponse({
          data: [
            {
              transaction_id: TX_ID,
              membership_id: "77777777-7777-4777-8777-777777777777",
              outlet_id: OUTLET_ID,
              outlet_name: "Cabang Dago",
              kind: "earn",
              receipt: "KS-001",
              earned: 3,
              spent: 0,
              occurred_at: "2026-12-13T04:00:00Z",
              created_at: "2026-12-13T04:00:05Z",
              reason: null,
              reward_name: null,
              actor_label: "Kasir Budi",
              reversed: false,
            },
          ],
          next_cursor: null,
          request_id: "req-4",
        });
      }
      if (url === `/api/v1/transactions/${TX_ID}/reverse`) {
        reverseHeaders = init?.headers;
        reverseBody = typeof init?.body === "string" ? init.body : "";
        return jsonResponse(
          {
            data: {
              case_id: CASE_ID,
              state: "open",
            },
            request_id: "req-5",
          },
          202,
        );
      }
      if (url === "/api/v1/transactions/claims") {
        return jsonResponse(
          {
            data: {
              transaction_id: "88888888-8888-4888-8888-888888888888",
              membership_id: "77777777-7777-4777-8777-777777777777",
              kind: "claim",
              receipt: "KS-009",
              earned: 2,
              spent: 0,
              balance_before: 1,
              balance_after: 3,
              occurred_at: "2026-12-13T05:00:00Z",
              reward_name: null,
            },
            request_id: "req-6",
          },
          201,
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(
      <OwnerTransactionsView
        accessStatus="authorized"
        userEmail="pemilik@kopisela.id"
      />,
    );

    const cancelButtons = await screen.findAllByRole("button", {
      name: "Batalkan",
    });
    const firstCancelButton = cancelButtons[0];
    if (!firstCancelButton) {
      throw new Error("Tombol Batalkan tidak ditemukan");
    }
    await user.click(firstCancelButton);

    await user.type(
      screen.getByLabelText("Alasan pembatalan"),
      "Salah input jumlah item",
    );
    await user.click(
      screen.getByRole("button", { name: "Konfirmasi pembatalan" }),
    );

    expect(
      await screen.findByText(new RegExp(`Kasus tinjauan #${CASE_ID} dibuka`)),
    ).toBeInTheDocument();

    const headerMap = new Headers(reverseHeaders);
    expect(headerMap.get("Idempotency-Key")).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    expect(JSON.parse(reverseBody)).toEqual({
      reason: "Salah input jumlah item",
    });

    await user.click(screen.getByRole("button", { name: "Klaim susulan" }));
    await user.type(
      screen.getByLabelText("ID sesi QR pelanggan (earn)"),
      SCAN_ID,
    );
    await user.type(screen.getByLabelText("Nomor struk asli"), "KS-009");
    const itemsInput = screen.getByLabelText("Jumlah item berbayar");
    await user.clear(itemsInput);
    await user.type(itemsInput, "2");
    await user.type(
      screen.getByLabelText("Alasan klaim susulan"),
      "Struk tertinggal saat jam sibuk",
    );
    await user.click(
      screen.getByRole("button", { name: "Simpan klaim susulan" }),
    );

    expect(
      await screen.findByText(/Klaim susulan struk KS-009 berhasil \(\+2 stamp\)/),
    ).toBeInTheDocument();
  });

  it("AdminCasesView: state kosong menampilkan Tidak ada kasus terbuka", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        data: [],
        next_cursor: null,
        request_id: "req-empty",
      }),
    );

    render(
      <AdminCasesView
        accessStatus="authorized"
        userEmail="admin@platform.id"
      />,
    );

    expect(
      await screen.findByText("Tidak ada kasus terbuka"),
    ).toBeInTheDocument();
  });

  it("AdminCasesView: Selesaikan kasus mengirim version & menangani 409 STALE_VERSION", async () => {
    const user = userEvent.setup();
    let resolveCount = 0;
    let firstHeaders: HeadersInit | undefined;
    let firstBody = "";

    fetchMock.mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/v1/admin/cases?")) {
        return jsonResponse({
          data: [
            {
              id: CASE_ID,
              transaction_id: TX_ID,
              transaction_kind: "earn",
              receipt: "KS-001",
              earned: 4,
              spent: 0,
              merchant_id: OWNER_MERCHANT_ID,
              merchant_name: "Kopi Sela",
              outlet_id: OUTLET_ID,
              outlet_name: "Cabang Dago",
              state: "open",
              reason: "Saldo pelanggan sudah terlanjur ditukar",
              resolution: null,
              version: 3,
              created_at: "2026-12-13T04:10:00Z",
              resolved_at: null,
            },
          ],
          next_cursor: null,
          request_id: "req-cases",
        });
      }
      if (url === `/api/v1/admin/cases/${CASE_ID}/resolve`) {
        resolveCount += 1;
        if (resolveCount === 1) {
          firstHeaders = init?.headers;
          firstBody = typeof init?.body === "string" ? init.body : "";
          return jsonResponse(
            {
              error: {
                code: "STALE_VERSION",
                message: "Versi kasus sudah berubah.",
                retryable: false,
              },
              request_id: "req-stale",
            },
            409,
          );
        }
        return jsonResponse({
          data: {
            id: CASE_ID,
            transaction_id: TX_ID,
            transaction_kind: "earn",
            receipt: "KS-001",
            earned: 4,
            spent: 0,
            merchant_id: OWNER_MERCHANT_ID,
            merchant_name: "Kopi Sela",
            outlet_id: OUTLET_ID,
            outlet_name: "Cabang Dago",
            state: "resolved",
            reason: "Saldo pelanggan sudah terlanjur ditukar",
            resolution: "Sudah diselesaikan dengan pemilik.",
            version: 4,
            created_at: "2026-12-13T04:10:00Z",
            resolved_at: "2026-12-13T04:20:00Z",
          },
          request_id: "req-resolved",
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(
      <AdminCasesView
        accessStatus="authorized"
        userEmail="admin@platform.id"
      />,
    );

    const openResolveBtn = await screen.findByRole("button", {
      name: "Selesaikan kasus",
    });
    await user.click(openResolveBtn);

    await user.type(
      screen.getByLabelText("Catatan keputusan"),
      "Sudah diselesaikan dengan pemilik.",
    );
    await user.click(screen.getByRole("button", { name: "Selesaikan kasus" }));

    expect(
      await screen.findByText(
        "Data kasus telah berubah di sesi lain. Muat ulang daftar sebelum menyimpan keputusan.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Muat ulang" }),
    ).toBeInTheDocument();

    const headerMap = new Headers(firstHeaders);
    expect(headerMap.get("Idempotency-Key")).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    expect(JSON.parse(firstBody)).toEqual({
      resolution: "Sudah diselesaikan dengan pemilik.",
      version: 3,
    });

    await user.click(screen.getByRole("button", { name: "Selesaikan kasus" }));
    await waitFor(() => {
      expect(
        screen.getByText(
          "Kasus struk KS-001 ditandai selesai. Saldo kartu tidak diubah.",
        ),
      ).toBeInTheDocument();
    });
  });
});
