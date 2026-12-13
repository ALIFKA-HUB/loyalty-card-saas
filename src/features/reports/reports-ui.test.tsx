import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminMerchantsView } from "@/features/operations/admin-merchants-view";
import { OwnerDashboardView } from "@/features/reports/owner-dashboard-view";

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const MERCHANT_ID = "11111111-1111-4111-8111-111111111111";
const OUTLET_KEMANG = "22222222-2222-4222-8222-222222222222";
const OUTLET_CIPETE = "33333333-3333-4333-8333-333333333333";
const PROGRAM_ID = "44444444-4444-4444-8444-444444444444";

describe("T8.2 UI M6 (/owner) & Ringkasan Pilot A1 (/admin/merchants)", () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    window.history.replaceState(null, "", "/owner");
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    fetchMock.mockReset();
    window.history.replaceState(null, "", "/");
  });

  function mockOwnerShellEndpoints(): void {
    fetchMock.mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/v1/merchants") {
        return jsonResponse({
          data: [
            {
              id: MERCHANT_ID,
              name: "Kopi Sela",
              slug: "kopi-sela",
              state: "active",
              role: "owner",
            },
          ],
          request_id: "req-m",
        });
      }
      if (url === `/api/v1/merchants/${MERCHANT_ID}`) {
        return jsonResponse({
          data: {
            id: MERCHANT_ID,
            name: "Kopi Sela",
            slug: "kopi-sela",
            state: "active",
            program_id: PROGRAM_ID,
            outlets: [
              {
                id: OUTLET_KEMANG,
                merchant_id: MERCHANT_ID,
                name: "Kemang",
                timezone: "Asia/Jakarta",
                state: "active",
              },
              {
                id: OUTLET_CIPETE,
                merchant_id: MERCHANT_ID,
                name: "Cipete",
                timezone: "Asia/Jakarta",
                state: "active",
              },
            ],
            staff: [],
            invitations: [],
          },
          request_id: "req-d",
        });
      }
      if (url === `/api/v1/programs/${PROGRAM_ID}`) {
        return jsonResponse({
          data: {
            id: PROGRAM_ID,
            merchant_id: MERCHANT_ID,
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
            published_at: "2026-10-01T00:00:00Z",
            locked_at: "2026-10-01T00:00:00Z",
            version: 1,
            rewards: [],
            active_outlet_count: 2,
            join_url: "http://localhost:3000/join/kopi-sela",
          },
          request_id: "req-p",
        });
      }
      if (url.startsWith(`/api/v1/merchants/${MERCHANT_ID}/reports`)) {
        const parsed = new URL(url, "http://localhost");
        const month = parsed.searchParams.get("month");
        if (month === "2026-10") {
          return jsonResponse({
            data: {
              new_members: 100,
              paid_sales: 145,
              redemptions: 11,
              eligible: 100,
              returned: 27,
              pending: 0,
              return_rate: 27.0,
              ready_at: null,
              as_of: "2026-12-13T10:00:00Z",
              by_origin_outlet: [
                {
                  outlet_id: OUTLET_KEMANG,
                  outlet_name: "Kemang",
                  new_members: 62,
                  eligible: 62,
                  returned: 17,
                  pending: 0,
                  return_rate: 27.4,
                  paid_sales: 84,
                  redemptions: 7,
                },
                {
                  outlet_id: OUTLET_CIPETE,
                  outlet_name: "Cipete",
                  new_members: 38,
                  eligible: 38,
                  returned: 10,
                  pending: 0,
                  return_rate: 26.3,
                  paid_sales: 61,
                  redemptions: 4,
                },
              ],
            },
            request_id: "req-r-10",
          });
        }
        return jsonResponse({
          data: {
            new_members: 38,
            paid_sales: 0,
            redemptions: 0,
            eligible: 0,
            returned: 0,
            pending: 38,
            return_rate: null,
            ready_at: "2026-12-30T16:59:59Z",
            as_of: "2026-12-13T10:00:00Z",
            by_origin_outlet: [],
          },
          request_id: "req-r-pending",
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
  }

  it("OwnerDashboardView: menampilkan metrik matang 27,0% dan menyinkronkan filter ke URL", async () => {
    const user = userEvent.setup();
    mockOwnerShellEndpoints();

    render(
      <OwnerDashboardView
        accessStatus="authorized"
        userEmail="pemilik@kopisela.id"
        initialMonth="2026-10"
      />,
    );

    expect(await screen.findByText("27,0%")).toBeInTheDocument();
    expect(
      screen.getByText("27 dari 100 anggota kembali membeli"),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Kemang").length).toBeGreaterThan(0);

    await user.selectOptions(
      screen.getByLabelText("Outlet asal anggota"),
      OUTLET_KEMANG,
    );
    await waitFor(() => {
      expect(window.location.search).toContain(`outlet_id=${OUTLET_KEMANG}`);
    });

    await user.click(
      screen.getByRole("button", { name: "Lihat kelompok sebelumnya" }),
    );
    await waitFor(() => {
      expect(window.location.search).toContain("month=2026-09");
    });
  });

  it("OwnerDashboardView: menampilkan pesan Masih mengamati saat pending dan Cetak QR saat belum ada pembelian", async () => {
    mockOwnerShellEndpoints();

    render(
      <OwnerDashboardView
        accessStatus="authorized"
        userEmail="pemilik@kopisela.id"
        initialMonth="2026-12"
      />,
    );

    expect(
      await screen.findByText(/Masih mengamati 38 anggota\. Hasil lengkap tersedia/),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Cetak QR" }).length).toBeGreaterThan(0);
  });

  it("AdminMerchantsView: menampilkan ringkasan kelompok pilot agregat & pindah kohort", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/admin/merchants");

    fetchMock.mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/v1/admin/merchants") {
        return jsonResponse({ data: [], next_cursor: null, request_id: "req-m" });
      }
      if (url === "/api/v1/admin/pilot?cohort=1") {
        return jsonResponse({
          data: {
            cohort: 1,
            size: 99,
            matured: 99,
            returned: 12,
            return_rate: null,
            ready_at: null,
            as_of: "2026-12-13T10:00:00Z",
          },
          request_id: "req-p1",
        });
      }
      if (url === "/api/v1/admin/pilot?cohort=2") {
        return jsonResponse({
          data: {
            cohort: 2,
            size: 100,
            matured: 100,
            returned: 27,
            return_rate: 27.0,
            ready_at: "2026-11-30T16:59:59Z",
            as_of: "2026-12-13T10:00:00Z",
          },
          request_id: "req-p2",
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(
      <AdminMerchantsView
        accessStatus="authorized"
        userEmail="admin@platform.id"
      />,
    );

    expect(await screen.findByText("99/100")).toBeInTheDocument();
    expect(screen.getByText("Menunggu (99/100)")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Berikutnya" }));

    expect(await screen.findByText("100/100")).toBeInTheDocument();
    expect(screen.getByText("27,0%")).toBeInTheDocument();
  });
});
