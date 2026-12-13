import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CashierOutletOption } from "@/shared/client/checkout-types";
import { CashierScannerView } from "./cashier-scanner-view";

const mockPush = vi.fn();
const mockRefresh = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockPush,
    refresh: mockRefresh,
  }),
}));

const OUTLET: CashierOutletOption = {
  id: "30000000-0000-4000-8000-000000000001",
  merchant_id: "20000000-0000-4000-8000-000000000001",
  merchant_name: "Kopi Sela",
  name: "Kemang",
  timezone: "Asia/Jakarta",
  state: "active",
};

describe("T5.1 K1 CashierScannerView regression", () => {
  const originalMediaDevices = navigator.mediaDevices;

  beforeEach(() => {
    mockPush.mockReset();
    mockRefresh.mockReset();
  });

  afterEach(() => {
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: originalMediaDevices,
    });
  });

  it("stopDuringPendingGetUserMedia: stops late MediaStream tracks and keeps manual backup-code mode when cancelled mid-flight", async () => {
    const user = userEvent.setup();
    const trackStopMock = vi.fn();
    let resolveStream!: (stream: MediaStream) => void;

    const getUserMediaMock = vi.fn(
      () =>
        new Promise<MediaStream>((resolve) => {
          resolveStream = resolve;
        }),
    );

    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: getUserMediaMock,
      },
    });

    render(
      <CashierScannerView
        accessStatus="authorized"
        userEmail="kasir.kemang@example.test"
        outlets={[OUTLET]}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Mulai kamera" }));
    expect(getUserMediaMock).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole("button", { name: "Hentikan kamera" }),
    ).toBeInTheDocument();

    // Batalkan dengan beralih ke input manual sebelum getUserMedia selesai
    await user.click(screen.getByRole("button", { name: "Masukkan kode" }));
    expect(
      screen.getByLabelText("Kode cadangan 8 digit"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Mulai kamera" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Hentikan kamera" }),
    ).not.toBeInTheDocument();

    // Selesaikan getUserMedia yang tertunda dan pastikan track kamera langsung dihentikan
    await act(async () => {
      resolveStream({
        getTracks: () => [{ stop: trackStopMock }],
      } as unknown as MediaStream);
    });

    expect(trackStopMock).toHaveBeenCalledTimes(1);
    expect(
      screen.getByLabelText("Kode cadangan 8 digit"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Hentikan kamera" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Mulai kamera" }),
    ).toBeInTheDocument();
  });
});
