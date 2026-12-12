export const SEED_EMAILS = {
  admin: "admin@loyalty.example.test",
  ownerSela: "owner.sela@example.test",
  kasirKemang: "kasir.kemang@example.test",
  kasirCipete: "kasir.cipete@example.test",
  revokedSela: "revoked.sela@example.test",
  ownerRona: "owner.rona@example.test",
  kasirRona: "kasir.rona@example.test",
  pelanggan: "pelanggan@example.test",
  guest: null,
} as const;

export const SEED_SLUGS = {
  kopiSela: "kopi-sela",
  tehRona: "teh-rona",
} as const;

export const SEED_IDS = {
  users: {
    admin: "10000000-0000-4000-8000-000000000001",
    ownerSela: "10000000-0000-4000-8000-000000000002",
    kasirKemang: "10000000-0000-4000-8000-000000000003",
    kasirCipete: "10000000-0000-4000-8000-000000000004",
    revokedSela: "10000000-0000-4000-8000-000000000005",
    ownerRona: "10000000-0000-4000-8000-000000000006",
    kasirRona: "10000000-0000-4000-8000-000000000007",
    pelanggan: "10000000-0000-4000-8000-000000000008",
    guest: "10000000-0000-4000-8000-000000000009",
  },
  merchants: {
    kopiSela: "20000000-0000-4000-8000-000000000001",
    tehRona: "20000000-0000-4000-8000-000000000002",
  },
  outlets: {
    kemang: "30000000-0000-4000-8000-000000000001",
    cipete: "30000000-0000-4000-8000-000000000002",
    menteng: "30000000-0000-4000-8000-000000000003",
  },
  wallets: {
    pelanggan: "40000000-0000-4000-8000-000000000001",
    guest: "40000000-0000-4000-8000-000000000002",
  },
  platformAdmins: {
    admin: "50000000-0000-4000-8000-000000000001",
  },
  staff: {
    ownerSela: "60000000-0000-4000-8000-000000000001",
    kasirKemang: "60000000-0000-4000-8000-000000000002",
    kasirCipete: "60000000-0000-4000-8000-000000000003",
    revokedSela: "60000000-0000-4000-8000-000000000004",
    ownerRona: "60000000-0000-4000-8000-000000000005",
    kasirRona: "60000000-0000-4000-8000-000000000006",
  },
  subscriptions: {
    kemang: "70000000-0000-4000-8000-000000000001",
    cipete: "70000000-0000-4000-8000-000000000002",
    menteng: "70000000-0000-4000-8000-000000000003",
  },
  invitations: {
    sela: "80000000-0000-4000-8000-000000000001",
    rona: "80000000-0000-4000-8000-000000000002",
  },
  payments: {
    kemang: "90000000-0000-4000-8000-000000000001",
    menteng: "90000000-0000-4000-8000-000000000002",
  },
  auditEvents: {
    sela: "a0000000-0000-4000-8000-000000000001",
    rona: "a0000000-0000-4000-8000-000000000002",
  },
  requestIds: {
    selaAudit: "b0000000-0000-4000-8000-000000000001",
    ronaAudit: "b0000000-0000-4000-8000-000000000002",
  },
} as const;

export type SeedUserKey = keyof typeof SEED_IDS.users;
export type SeedMerchantKey = keyof typeof SEED_IDS.merchants;
export type SeedOutletKey = keyof typeof SEED_IDS.outlets;

export interface SyntheticStaffSeed {
  readonly staffId: string;
  readonly userId: string;
  readonly email: string;
  readonly merchantId: string;
  readonly outletId: string | null;
  readonly role: "owner" | "cashier";
  readonly active: boolean;
}

export const SEED_STAFF: readonly SyntheticStaffSeed[] = [
  {
    staffId: SEED_IDS.staff.ownerSela,
    userId: SEED_IDS.users.ownerSela,
    email: SEED_EMAILS.ownerSela,
    merchantId: SEED_IDS.merchants.kopiSela,
    outletId: null,
    role: "owner",
    active: true,
  },
  {
    staffId: SEED_IDS.staff.kasirKemang,
    userId: SEED_IDS.users.kasirKemang,
    email: SEED_EMAILS.kasirKemang,
    merchantId: SEED_IDS.merchants.kopiSela,
    outletId: SEED_IDS.outlets.kemang,
    role: "cashier",
    active: true,
  },
  {
    staffId: SEED_IDS.staff.kasirCipete,
    userId: SEED_IDS.users.kasirCipete,
    email: SEED_EMAILS.kasirCipete,
    merchantId: SEED_IDS.merchants.kopiSela,
    outletId: SEED_IDS.outlets.cipete,
    role: "cashier",
    active: true,
  },
  {
    staffId: SEED_IDS.staff.revokedSela,
    userId: SEED_IDS.users.revokedSela,
    email: SEED_EMAILS.revokedSela,
    merchantId: SEED_IDS.merchants.kopiSela,
    outletId: SEED_IDS.outlets.kemang,
    role: "cashier",
    active: false,
  },
  {
    staffId: SEED_IDS.staff.ownerRona,
    userId: SEED_IDS.users.ownerRona,
    email: SEED_EMAILS.ownerRona,
    merchantId: SEED_IDS.merchants.tehRona,
    outletId: null,
    role: "owner",
    active: true,
  },
  {
    staffId: SEED_IDS.staff.kasirRona,
    userId: SEED_IDS.users.kasirRona,
    email: SEED_EMAILS.kasirRona,
    merchantId: SEED_IDS.merchants.tehRona,
    outletId: SEED_IDS.outlets.menteng,
    role: "cashier",
    active: true,
  },
] as const;
