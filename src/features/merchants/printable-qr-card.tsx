"use client";

import { DownloadSimpleIcon, PrinterIcon } from "@phosphor-icons/react";
import Image from "next/image";
import QRCode from "qrcode";
import { useEffect, useState, type ReactElement } from "react";
import { Action } from "@/shared/ui/action";

export interface PrintableQrCardProps {
  merchantName: string;
  slug: string;
  joinUrl?: string | null;
}

export function PrintableQrCard({
  merchantName,
  slug,
  joinUrl,
}: PrintableQrCardProps): ReactElement {
  const [resolvedUrl, setResolvedUrl] = useState<string>(
    joinUrl || `/join/${slug}`,
  );
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [qrError, setQrError] = useState(false);

  useEffect(() => {
    const targetUrl =
      joinUrl && /^https?:\/\//i.test(joinUrl)
        ? joinUrl
        : `${window.location.origin}/join/${slug}`;
    let cancelled = false;

    QRCode.toDataURL(targetUrl, {
      width: 512,
      margin: 4,
      errorCorrectionLevel: "M",
      color: {
        dark: "#000000",
        light: "#FFFFFF",
      },
    })
      .then((dataUrl) => {
        if (!cancelled) {
          setResolvedUrl(targetUrl);
          setQrDataUrl(dataUrl);
          setQrError(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setResolvedUrl(targetUrl);
          setQrError(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [joinUrl, slug]);

  return (
    <section
      id="cetak-qr"
      aria-labelledby="printable-qr-heading"
      className="flex flex-col gap-5 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5 sm:p-6"
    >
      <div className="flex flex-col gap-1">
        <h2
          id="printable-qr-heading"
          className="type-section-title text-[var(--text)]"
        >
          QR pendaftaran kedai
        </h2>
        <p className="type-caption text-[var(--secondary)]">
          Cetak atau unduh poster QR ini untuk diletakkan di meja kasir. QR
          menggunakan bidang putih datar dengan zona kosong empat modul agar
          mudah dipindai kamera HP.
        </p>
      </div>

      <div className="mx-auto flex w-full max-w-[340px] flex-col items-center gap-4 rounded-[20px] border border-[var(--divider)] bg-[#FFFFFF] p-6 text-center text-[#211F1B]">
        <div className="flex flex-col gap-1">
          <p className="text-[20px] leading-[28px] font-extrabold text-[#211F1B]">
            {merchantName}
          </p>
          <p className="text-[15px] leading-[22px] font-semibold text-[#58544B]">
            Pindai untuk mengambil kartu
          </p>
        </div>

        <div className="flex aspect-square w-full max-w-[240px] items-center justify-center rounded-[12px] border border-[#DED9D0] bg-[#FFFFFF] p-2">
          {qrError ? (
            <p role="alert" className="type-caption text-[var(--danger)]">
              Gagal membuat gambar QR. Muat ulang halaman untuk mencoba lagi.
            </p>
          ) : qrDataUrl ? (
            <Image
              src={qrDataUrl}
              alt={`Kode QR pendaftaran ${merchantName}`}
              width={240}
              height={240}
              unoptimized
              className="h-auto w-full"
            />
          ) : (
            <div
              role="status"
              aria-busy="true"
              aria-label="Menyiapkan kode QR pendaftaran"
              className="saffron-skeleton h-full w-full rounded-[8px] bg-[#DED9D0]"
            />
          )}
        </div>

        <p className="break-all font-mono text-[13px] leading-[18px] text-[#58544B]">
          {resolvedUrl}
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-3 print:hidden">
        <Action
          variant="primary"
          size="compact"
          disabled={!qrDataUrl}
          onClick={() => window.print()}
        >
          <PrinterIcon size={18} weight="regular" aria-hidden="true" />
          <span>Cetak QR</span>
        </Action>

        {qrDataUrl ? (
          <Action asChild variant="secondary" size="compact">
            <a href={qrDataUrl} download={`qr-pendaftaran-${slug}.png`}>
              <DownloadSimpleIcon
                size={18}
                weight="regular"
                aria-hidden="true"
              />
              <span>Unduh PNG</span>
            </a>
          </Action>
        ) : null}
      </div>
    </section>
  );
}
