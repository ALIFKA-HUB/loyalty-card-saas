import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Action } from "./action";
import { AsyncRegion } from "./async-region";
import { Field } from "./field";

describe("T1.2 komponen dasar Saffron", () => {
  it("pendingBlocksRepeat: membatasi klik berulang saat pending dan menampilkan kata kerja status", async () => {
    const user = userEvent.setup();
    const handleClick = vi.fn();

    render(
      <Action pending pendingLabel="Menyimpan…" onClick={handleClick}>
        Simpan program
      </Action>,
    );

    const button = screen.getByRole("button", { name: /Menyimpan…/i });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");

    await user.click(button);
    expect(handleClick).not.toHaveBeenCalled();
  });

  it("pendingBlocksRepeat: tombol nonaktif menampilkan penjelasan syaratnya", () => {
    render(
      <Action
        disabled
        disabledReason="Tambahkan minimal satu hadiah aktif terlebih dahulu."
      >
        Aktifkan program
      </Action>,
    );

    const button = screen.getByRole("button", { name: "Aktifkan program" });
    expect(button).toBeDisabled();
    const describedBy = button.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    expect(
      screen.getByText("Tambahkan minimal satu hadiah aktif terlebih dahulu."),
    ).toHaveAttribute("id", describedBy);
  });

  it("labelledField: menghubungkan label, petunjuk, dan pesan error dengan input", () => {
    render(
      <Field
        id="receipt-number"
        label="Nomor struk"
        hint="Contoh: KMG-0291"
        error="Nomor struk wajib diisi."
      />,
    );

    const input = screen.getByLabelText("Nomor struk");
    expect(input).toHaveAttribute("id", "receipt-number");
    expect(input).toHaveAttribute("aria-invalid", "true");

    const errorEl = screen.getByRole("alert");
    expect(errorEl).toHaveTextContent("Nomor struk wajib diisi.");

    const describedBy = input.getAttribute("aria-describedby") ?? "";
    expect(describedBy).toContain(errorEl.id);
    expect(screen.getByText("Contoh: KMG-0291")).toBeInTheDocument();
  });

  it("regionStates: merender status loading, empty, error, dan full sesuai DESIGN", () => {
    const { rerender } = render(
      <AsyncRegion status="loading" loadingLabel="Memuat kartu dompet">
        <p>Isi dompet</p>
      </AsyncRegion>,
    );

    const loadingRegion = screen.getByLabelText("Memuat kartu dompet");
    expect(loadingRegion).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText("Isi dompet")).not.toBeInTheDocument();

    rerender(
      <AsyncRegion
        status="empty"
        emptyTitle="Belum ada kartu"
        emptyDescription="Pindai QR pendaftaran di kedai dengan kamera HP."
        emptyAction={<Action>Buka panduan</Action>}
      >
        <p>Isi dompet</p>
      </AsyncRegion>,
    );

    expect(screen.getByText("Belum ada kartu")).toBeInTheDocument();
    expect(
      screen.getByText("Pindai QR pendaftaran di kedai dengan kamera HP."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Buka panduan" }),
    ).toBeInTheDocument();

    rerender(
      <AsyncRegion
        status="error"
        errorMessage="Gagal memuat saldo terbaru."
        errorAction={<Action variant="secondary">Coba lagi</Action>}
      >
        <p>Isi dompet</p>
      </AsyncRegion>,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Gagal memuat saldo terbaru.",
    );
    expect(
      screen.getByRole("button", { name: "Coba lagi" }),
    ).toBeInTheDocument();

    rerender(
      <AsyncRegion status="full">
        <p>Isi dompet</p>
      </AsyncRegion>,
    );

    expect(screen.getByText("Isi dompet")).toBeInTheDocument();
  });
});
