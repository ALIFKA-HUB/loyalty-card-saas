import type { ReactNode } from "react";
import { StaffShell, type StaffNavItem } from "@/shared/ui/staff-shell";

const ADMIN_NAV_ITEMS: StaffNavItem[] = [
  { href: "/admin/merchants", label: "Merek & undangan" },
  { href: "/admin/billing", label: "Tagihan outlet" },
  { href: "/admin/cases", label: "Kasus tinjauan" },
  { href: "/account", label: "Akun" },
];

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <StaffShell
      areaLabel="Admin platform"
      homeHref="/admin/merchants"
      navItems={ADMIN_NAV_ITEMS}
    >
      {children}
    </StaffShell>
  );
}
