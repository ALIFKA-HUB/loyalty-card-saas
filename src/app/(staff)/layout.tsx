import type { ReactNode } from "react";
import { StaffShell, type StaffNavItem } from "@/shared/ui/staff-shell";

const STAFF_NAV_ITEMS: StaffNavItem[] = [
  { href: "/owner", label: "Ringkasan", matchExact: true },
  { href: "/owner/transactions", label: "Transaksi" },
  { href: "/owner/program", label: "Program" },
  { href: "/owner/outlets", label: "Outlet & staf" },
  { href: "/cashier", label: "Kasir" },
  { href: "/account", label: "Akun" },
];

export default function StaffLayout({ children }: { children: ReactNode }) {
  return (
    <StaffShell areaLabel="Kedai" homeHref="/owner/outlets" navItems={STAFF_NAV_ITEMS}>
      {children}
    </StaffShell>
  );
}
