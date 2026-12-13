import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatRupiah } from "@/shared/client/format";
import { InviteView } from "./invite-view";

const mockPush = vi.fn();
const mockRefresh = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockPush,
    refresh: mockRefresh,
  }),
}));

describe("T3.1 M1 InviteView dan formatRupiah", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    mockPush.mockReset();
    mockRefresh.mockReset();
    window.history.replaceState(null, "", "/invite");
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("formatRupiah: memformat angka integer rupiah sesuai DESIGN", () => {
    expect(formatRupiah(27000)).toBe("Rp27.000");
    expect(formatRupiah(150000)).toBe("Rp150.000");
    expect(formatRupiah(0)).toBe("Rp0");
  });

  it("M1 belum login: membersihkan fragment token dari URL dan mengarahkan ke /account", async () => {
    window.history.replaceState(null, "", "/invite#token=rahasia-token-123");

    render(<InviteView isVerified={false} userEmail={null} />);

    await waitFor(() => {
      expect(window.location.hash).toBe("");
    });

    const loginLink = screen.getByRole("link", { name: /Masuk ke akun/i });
    expect(loginLink).toHaveAttribute("href", "/account?next=/invite");
    expect(
      screen.getByText(/Tautan undangan telah dibaca dan dihapus/i),
    ).toBeInTheDocument();
  });

  it("M1 terverifikasi: membaca token fragment, menghapus hash, dan mengirim Idempotency-Key ke API", async () => {
    window.history.replaceState(null, "", "/invite#token=tok-owner-99");
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            merchant_id: "11111111-1111-4111-8111-111111111111",
            role: "owner",
            outlet_id: null,
          },
          request_id: "22222222-2222-4222-8222-222222222222",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    globalThis.fetch = fetchMock;

    render(<InviteView isVerified userEmail="pemilik@kopisela.example.test" />);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    expect(window.location.hash).toBe("");

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/v1/merchants/invitations/accept");
    expect(init.method).toBe("POST");
    const headers = init.headers as Headers;
    expect(headers.get("Idempotency-Key")).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(JSON.parse(String(init.body))).toEqual({ token: "tok-owner-99" });

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith("/owner/outlets");
    });
  });

  it("M1 INVITE_EXPIRED: menampilkan pesan kedaluwarsa yang jelas dalam bahasa Indonesia", async () => {
    window.history.replaceState(null, "", "/invite#token=tok-expired");
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: "INVITE_EXPIRED",
            message: "Tautan undangan sudah kedaluwarsa.",
            retryable: false,
          },
          request_id: "33333333-3333-4333-8333-333333333333",
        }),
        { status: 410, headers: { "Content-Type": "application/json" } },
      ),
    );

    render(<InviteView isVerified userEmail="kasir@kopisela.example.test" />);

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Undangan kedaluwarsa" }),
      ).toBeInTheDocument();
    });
    expect(
      screen.getByText("Tautan undangan sudah kedaluwarsa."),
    ).toBeInTheDocument();
  });
});
