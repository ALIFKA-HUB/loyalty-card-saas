import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminBillingView } from "@/features/operations/admin-billing-view";

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const MERCHANT_ID = "11111111-1111-4111-8111-111111111111";
const OUTLET_1 = "22222222-2222-4222-8222-222222222222";
const OUTLET_2 = "33333333-3333-4333-8333-333333333333";

describe("T8.3 UI A2 Hentikan outlet (/admin/billing)", () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });

  it("finalStopRequiresOutlet: menghentikan outlet aktif terakhir menampilkan pemilih outlet penukaran & pratinjau arsip 30 hari", async () => {
    const user = userEvent.setup();
    let stopHeaders: HeadersInit | undefined;
    let stopBody = "";

    fetchMock.mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/v1/admin/merchants")) {
        return jsonResponse({
          data: [
            {
              id: MERCHANT_ID,
              name: "Kopi Sela",
              slug: "kopi-sela",
              state: "active",
              version: 1,
              created_at: "2026-11-01T00:00:00Z",
              outlets: [
                {
                  id: OUTLET_1,
                  merchant_id: MERCHANT_ID,
                  name: "Kemang",
                  timezone: "Asia/Jakarta",
                  state: "active",
                  subscription: {
                    id: "44444444-4444-4444-8444-444444444444",
                    outlet_id: OUTLET_1,
                    monthly_idr: 150000,
                    state: "active",
                    trial_ends_at: "2026-12-01T00:00:00Z",
                    paid_until: "2026-12-31T00:00:00Z",
                  },
                },
                {
                  id: OUTLET_2,
                  merchant_id: MERCHANT_ID,
                  name: "Cipete",
                  timezone: "Asia/Jakarta",
                  state: "stopped",
                  subscription: null,
                },
              ],
              invitations: [],
            },
          ],
          next_cursor: null,
          request_id: "req-m",
        });
      }
      if (url === `/api/v1/admin/outlets/${OUTLET_1}/stop`) {
        stopHeaders = init?.headers;
        stopBody = typeof init?.body === "string" ? init.body : "";
        return jsonResponse({
          data: {
            outlet_state: "redemption_only",
            merchant_state: "closing",
            redeem_until: "2027-01-12T12:00:00Z",
            closing_outlet_id: OUTLET_2,
          },
          request_id: "req-stop",
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(
      <AdminBillingView
        accessStatus="authorized"
        userEmail="admin@platform.id"
      />,
    );

    const stopButtons = await screen.findAllByRole("button", {
      name: "Hentikan outlet",
    });
    const firstStop = stopButtons[0];
    if (!firstStop) {
      throw new Error("Tombol Hentikan outlet tidak ditemukan");
    }
    await user.click(firstStop);

    expect(
      screen.getByText(/Ini adalah outlet aktif terakhir pada Kopi Sela/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/masa penukaran 30 hari \(720 jam\)/),
    ).toBeInTheDocument();

    await user.selectOptions(
      screen.getByLabelText("Outlet pelaksana penukaran"),
      OUTLET_2,
    );
    await user.type(
      screen.getByLabelText("Alasan penghentian"),
      "Kedai berhenti beroperasi sementara",
    );
    await user.click(
      screen.getByRole("button", { name: "Konfirmasi hentikan outlet" }),
    );

    await waitFor(() => {
      expect(
        screen.getByText(/masuk masa penukaran 30 hari hingga/i),
      ).toBeInTheDocument();
    });

    const headerMap = new Headers(stopHeaders);
    expect(headerMap.get("Idempotency-Key")).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    expect(JSON.parse(stopBody)).toEqual({
      reason: "Kedai berhenti beroperasi sementara",
      closing_outlet_id: OUTLET_2,
    });
  });

  it("oneBranchStops: menghentikan satu cabang saat ada cabang aktif lain tidak meminta closing_outlet_id", async () => {
    const user = userEvent.setup();
    let stopBody = "";

    fetchMock.mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/v1/admin/merchants")) {
        return jsonResponse({
          data: [
            {
              id: MERCHANT_ID,
              name: "Kopi Sela",
              slug: "kopi-sela",
              state: "active",
              version: 1,
              created_at: "2026-11-01T00:00:00Z",
              outlets: [
                {
                  id: OUTLET_1,
                  merchant_id: MERCHANT_ID,
                  name: "Kemang",
                  timezone: "Asia/Jakarta",
                  state: "active",
                  subscription: null,
                },
                {
                  id: OUTLET_2,
                  merchant_id: MERCHANT_ID,
                  name: "Cipete",
                  timezone: "Asia/Jakarta",
                  state: "active",
                  subscription: null,
                },
              ],
              invitations: [],
            },
          ],
          next_cursor: null,
          request_id: "req-m",
        });
      }
      if (url === `/api/v1/admin/outlets/${OUTLET_1}/stop`) {
        stopBody = typeof init?.body === "string" ? init.body : "";
        return jsonResponse({
          data: {
            outlet_state: "stopped",
            merchant_state: "active",
            redeem_until: null,
            closing_outlet_id: null,
          },
          request_id: "req-stop",
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(
      <AdminBillingView
        accessStatus="authorized"
        userEmail="admin@platform.id"
      />,
    );

    const stopButtons = await screen.findAllByRole("button", {
      name: "Hentikan outlet",
    });
    const firstStop = stopButtons[0];
    if (!firstStop) {
      throw new Error("Tombol Hentikan outlet tidak ditemukan");
    }
    await user.click(firstStop);

    expect(
      screen.queryByLabelText("Outlet pelaksana penukaran"),
    ).not.toBeInTheDocument();

    await user.type(
      screen.getByLabelText("Alasan penghentian"),
      "Cabang Kemang tutup renovasi",
    );
    await user.click(
      screen.getByRole("button", { name: "Konfirmasi hentikan outlet" }),
    );

    await waitFor(() => {
      expect(
        screen.getByText(/Cabang aktif lain pada Kopi Sela tetap berjalan/),
      ).toBeInTheDocument();
    });

    expect(JSON.parse(stopBody)).toEqual({
      reason: "Cabang Kemang tutup renovasi",
    });
  });
});
