"use client";

import { CoffeeIcon } from "@phosphor-icons/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactElement, ReactNode } from "react";

export interface StaffNavItem {
  href: string;
  label: string;
  matchExact?: boolean;
}

export interface StaffShellProps {
  areaLabel: string;
  homeHref: string;
  navItems: StaffNavItem[];
  children: ReactNode;
}

function isLinkActive(pathname: string, item: StaffNavItem): boolean {
  if (item.matchExact) {
    return pathname === item.href;
  }
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

export function StaffShell({
  areaLabel,
  homeHref,
  navItems,
  children,
}: StaffShellProps): ReactElement {
  const pathname = usePathname();

  return (
    <div
      data-theme="staff"
      className="min-h-dvh bg-[var(--canvas)] text-[var(--text)]"
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-[10px] focus:border focus:border-[var(--primary-border)] focus:bg-[var(--primary)] focus:px-4 focus:py-2.5 focus:text-[15px] focus:font-bold focus:text-[var(--on-primary)]"
      >
        Lewati ke isi utama
      </a>

      <header className="border-b border-[var(--divider)] bg-[var(--surface)]">
        <div className="mx-auto flex w-full max-w-[1200px] flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 py-3 sm:px-6 lg:px-10">
          <div className="flex min-w-0 items-center gap-2.5">
            <Link
              href={homeHref}
              prefetch={false}
              className="inline-flex min-h-[44px] min-w-0 items-center gap-2.5 rounded-[10px] pr-2 font-bold text-[var(--text)]"
            >
              <span
                aria-hidden="true"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-[var(--primary-border)] bg-[var(--primary)] text-[var(--on-primary)]"
              >
                <CoffeeIcon size={20} weight="regular" />
              </span>
              <span className="truncate text-[17px] leading-[22px] font-bold">
                Dompet Saffron
              </span>
            </Link>

            <span className="type-caption shrink-0 rounded-full border border-[var(--divider)] bg-[var(--canvas)] px-2.5 py-0.5 text-[var(--secondary)]">
              {areaLabel}
            </span>
          </div>

          <nav
            aria-label={`Navigasi ${areaLabel.toLowerCase()}`}
            className="flex flex-wrap items-center gap-1.5"
          >
            {navItems.map((item) => {
              const active = isLinkActive(pathname, item);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  prefetch={false}
                  aria-current={active ? "page" : undefined}
                  className={[
                    "inline-flex min-h-[44px] items-center rounded-[10px] px-3 py-2 text-[14px] leading-[20px] font-bold transition-colors duration-150",
                    active
                      ? "border border-[var(--primary-border)] bg-[var(--primary)] text-[var(--on-primary)]"
                      : "border border-transparent text-[var(--secondary)] hover:border-[var(--divider)] hover:bg-[var(--canvas)] hover:text-[var(--text)]",
                  ].join(" ")}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>
      </header>

      <main
        id="main-content"
        className="safe-area-bottom mx-auto w-full max-w-[1200px] px-4 pt-6 pb-14 sm:px-6 lg:px-10 lg:pt-8"
      >
        {children}
      </main>
    </div>
  );
}
