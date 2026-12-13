import {
  CoffeeIcon,
  QrCodeIcon,
  StorefrontIcon,
} from "@phosphor-icons/react/dist/ssr";
import Link from "next/link";
import { Action } from "@/shared/ui/action";
import { Field } from "@/shared/ui/field";

const STAMP_SLOTS = Array.from({ length: 10 }, (_, index) => index < 9);

export default function HomePage() {
  return (
    <div className="min-h-dvh bg-[var(--canvas)] text-[var(--text)]">
      <header className="mx-auto flex w-full max-w-[1200px] flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-4 sm:px-6 lg:px-10">
        <Link
          href="/"
          className="inline-flex min-h-[44px] shrink-0 items-center gap-2.5 rounded-[10px] font-bold tracking-tight text-[var(--text)]"
        >
          <span
            aria-hidden="true"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[var(--primary)] text-[var(--on-primary)]"
          >
            <CoffeeIcon size={20} weight="regular" />
          </span>
          <span className="whitespace-nowrap text-[17px] leading-[22px] font-bold sm:text-[18px]">
            Dompet Saffron
          </span>
        </Link>

        <nav
          aria-label="Navigasi utama"
          className="flex items-center gap-1 sm:gap-2"
        >
          <Link
            href="/wallet"
            prefetch={false}
            className="inline-flex min-h-[44px] items-center rounded-[10px] px-2.5 text-[15px] font-semibold text-[var(--secondary)] hover:text-[var(--text)] sm:px-3"
          >
            Dompet
          </Link>
          <Link
            href="/cashier"
            prefetch={false}
            className="inline-flex min-h-[44px] items-center rounded-[10px] px-2.5 text-[15px] font-semibold text-[var(--secondary)] hover:text-[var(--text)] sm:px-3"
          >
            Kasir
          </Link>
          <Link
            href="/owner"
            prefetch={false}
            className="inline-flex min-h-[44px] items-center rounded-[10px] px-2.5 text-[15px] font-semibold text-[var(--secondary)] hover:text-[var(--text)] sm:px-3"
          >
            Pemilik
          </Link>
        </nav>
      </header>

      <main className="mx-auto flex w-full max-w-[1200px] flex-col gap-12 px-4 pt-6 pb-16 sm:px-6 lg:px-10 lg:pt-10">
        <section className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12">
          <div className="flex flex-col items-start gap-6 lg:col-span-6">
            <h1 className="text-[32px] leading-[40px] font-extrabold tracking-[-0.02em] text-[var(--text)] sm:text-[42px] sm:leading-[50px]">
              Satu dompet untuk semua kartu kedai kopi Anda
            </h1>
            <p className="max-w-[54ch] text-[16px] leading-[26px] text-[var(--secondary)]">
              Ambil kartu langsung dari browser saat mengantre tanpa mengunduh
              aplikasi. Kumpulkan stamp atau poin di seluruh cabang, lalu
              tunjukkan QR sekali pakai saat menukar hadiah.
            </p>
            <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
              <Action asChild>
                <Link href="/wallet" prefetch={false}>
                  <QrCodeIcon size={20} weight="regular" aria-hidden="true" />
                  <span>Buka dompet saya</span>
                </Link>
              </Action>
              <Action variant="secondary" asChild>
                <Link href="/cashier" prefetch={false}>
                  <StorefrontIcon
                    size={20}
                    weight="regular"
                    aria-hidden="true"
                  />
                  <span>Masuk layar kasir</span>
                </Link>
              </Action>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="mx-auto max-w-[440px]">
              <article
                aria-label="Pratinjau kartu Kopi Sela"
                className="relative flex aspect-[1.586/1] w-full flex-col justify-between rounded-[20px] bg-[#263A2E] p-4 text-[#FFFCF4] shadow-[0_18px_40px_rgba(0,0,0,0.35)] sm:p-6"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
                    <span
                      aria-hidden="true"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[#FFFCF4]/15 text-[14px] font-extrabold text-[#FFFCF4] sm:h-10 sm:w-10 sm:rounded-[12px]"
                    >
                      KS
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-[16px] leading-[22px] font-bold sm:text-[18px] sm:leading-[24px]">
                        Kopi Sela
                      </p>
                      <p className="type-caption truncate text-[#D4CEC1]">
                        Kemang &amp; Cipete
                      </p>
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="tabular-nums whitespace-nowrap text-[20px] leading-[26px] font-extrabold sm:text-[24px] sm:leading-[30px]">
                      9 stamp
                    </p>
                    <p className="type-caption whitespace-nowrap text-[#97E3BD]">
                      1 lagi gratis
                    </p>
                  </div>
                </div>

                <div
                  role="img"
                  aria-label="9 dari 10 stamp terkumpul"
                  className="mx-auto grid w-full max-w-[300px] grid-cols-5 justify-items-center gap-y-2 sm:max-w-[340px] sm:gap-y-2.5"
                >
                  {STAMP_SLOTS.map((filled, idx) => (
                    <span
                      key={idx}
                      className={[
                        "flex h-8 w-8 items-center justify-center rounded-full border sm:h-10 sm:w-10",
                        filled
                          ? "border-[#FFCB50] bg-[#FFCB50] text-[#211F1B]"
                          : "border-[#FFFCF4]/35 bg-transparent text-[#FFFCF4]/40",
                      ].join(" ")}
                    >
                      <CoffeeIcon
                        size={16}
                        weight="regular"
                        aria-hidden="true"
                      />
                    </span>
                  ))}
                </div>

                <div className="flex items-center justify-between text-[13px] leading-[18px] text-[#FFFCF4]/90 sm:text-[14px] sm:leading-[20px]">
                  <span className="truncate">Es kopi susu</span>
                  <span className="tabular-nums shrink-0 font-bold">
                    10 stamp
                  </span>
                </div>
              </article>

              <div
                role="group"
                aria-label="Tepi kartu Teh Rona"
                className="-mt-3 flex min-h-[60px] items-center justify-between rounded-b-[20px] border-t border-[#FFFCF4]/15 bg-[#5E2D24] px-5 pt-4 pb-3 text-[#FFFCF4]"
              >
                <span className="text-[16px] font-bold">Teh Rona</span>
                <span className="tabular-nums whitespace-nowrap text-[15px] font-bold text-[#FFFCF4]/90">
                  35 poin
                </span>
              </div>
            </div>
          </div>
        </section>

        <section
          data-theme="staff"
          aria-label="Pratinjau tema kasir dan pemilik"
          className="rounded-[20px] border border-[var(--divider)] bg-[var(--canvas)] p-5 text-[var(--text)] sm:p-8"
        >
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-end lg:gap-8">
            <div className="flex flex-col gap-2 lg:col-span-5">
              <h2 className="type-section-title">
                Layar terang untuk kasir dan pemilik
              </h2>
              <p className="text-[16px] leading-[24px] text-[var(--secondary)]">
                Satu scan mengenali tindakan pelanggan. Nomor struk tercatat
                unik per outlet per hari operasional agar pembukuan tetap rapi.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:col-span-7 lg:items-end">
              <Field
                id="demo-receipt"
                label="Nomor struk"
                placeholder="KMG-0291"
                hint="Gunakan nomor pada struk kasir kedai."
              />
              <div className="sm:pb-[26px]">
                <Action fullWidth>Konfirmasi transaksi</Action>
              </div>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
