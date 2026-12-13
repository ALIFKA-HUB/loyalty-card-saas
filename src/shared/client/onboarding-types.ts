export type StaffRole = "owner" | "cashier";

export type MerchantState = "draft" | "active" | "closing" | "archived";
export type OutletState = "draft" | "active" | "stopped" | "redemption_only";
export type SubscriptionState = "trial" | "paid" | "stopped";

export interface SubscriptionSummary {
  id: string;
  outlet_id: string;
  monthly_idr: number;
  trial_ends_at: string;
  state: SubscriptionState | string;
  paid_until: string | null;
  version: number;
}

export interface OutletSummary {
  id: string;
  merchant_id: string;
  name: string;
  timezone: string;
  state: OutletState | string;
  version: number;
}

export interface OutletWithSubscription extends OutletSummary {
  subscription: SubscriptionSummary | null;
}

export interface StaffMember {
  id: string;
  user_id: string;
  merchant_id: string;
  outlet_id: string | null;
  role: StaffRole | string;
  active: boolean;
  email: string | null;
  version: number;
}

export interface InvitationSummary {
  id: string;
  merchant_id: string;
  outlet_id: string | null;
  role: StaffRole | string;
  email_normalized: string;
  expires_at: string;
  accepted_by: string | null;
  revoked_at: string | null;
  version: number;
}

export interface MerchantListItem {
  id: string;
  name: string;
  slug: string;
  state: MerchantState | string;
  role: StaffRole | string;
  version: number;
  outlets: OutletSummary[];
}

export interface MerchantDetail {
  id: string;
  name: string;
  slug: string;
  state: MerchantState | string;
  program_id: string | null;
  version: number;
  outlets: OutletWithSubscription[];
  staff: StaffMember[];
  invitations: InvitationSummary[];
}

export interface AdminMerchantItem {
  id: string;
  name: string;
  slug: string;
  state: MerchantState | string;
  version: number;
  created_at: string;
  outlets: OutletWithSubscription[];
  invitations: InvitationSummary[];
}

export interface AcceptInviteResult {
  merchant_id: string;
  role: StaffRole | string;
  outlet_id: string | null;
}

export interface IssuedInvitation {
  id?: string;
  invitation_id?: string;
  merchant_id?: string;
  outlet_id?: string | null;
  role?: string;
  invite_url: string | null;
  expires_at: string;
}

export interface CreateMerchantResult {
  merchant_id: string;
  invitation_id: string;
  invite_url: string | null;
  expires_at: string;
}

export interface UpsertSubscriptionResult {
  subscription: SubscriptionSummary;
  outlet: OutletSummary;
}

export interface PaymentRecordResult {
  payment: {
    id: string;
    outlet_id: string;
    amount_idr: number;
    reference: string;
    paid_at: string;
    covers_until: string;
    admin_id: string;
  };
  subscription: SubscriptionSummary;
}

export interface StopOutletResult {
  outlet_state: "stopped" | "redemption_only";
  merchant_state: "active" | "closing";
  redeem_until: string | null;
  closing_outlet_id: string | null;
}

export interface BadgeDisplay {
  label: string;
  tone: "neutral" | "success" | "warning" | "danger";
}

export function describeMerchantState(state: string): BadgeDisplay {
  switch (state) {
    case "active":
      return { label: "Aktif", tone: "success" };
    case "closing":
      return { label: "Menutup", tone: "warning" };
    case "archived":
      return { label: "Diarsipkan", tone: "neutral" };
    case "draft":
    default:
      return { label: "Draf", tone: "neutral" };
  }
}

export function describeOutletState(state: string): BadgeDisplay {
  switch (state) {
    case "active":
      return { label: "Aktif", tone: "success" };
    case "redemption_only":
      return { label: "Khusus penukaran", tone: "warning" };
    case "stopped":
      return { label: "Dihentikan", tone: "danger" };
    case "draft":
    default:
      return { label: "Menunggu aktivasi", tone: "warning" };
  }
}

export function describeSubscriptionState(
  subscription: SubscriptionSummary | null,
  nowMs = Date.now(),
): BadgeDisplay {
  if (!subscription) {
    return { label: "Menunggu admin", tone: "warning" };
  }
  if (subscription.state === "stopped") {
    return { label: "Dihentikan", tone: "danger" };
  }
  if (subscription.state === "paid") {
    const paidUntilMs = subscription.paid_until
      ? new Date(subscription.paid_until).getTime()
      : NaN;
    if (Number.isFinite(paidUntilMs) && paidUntilMs < nowMs) {
      return { label: "Jatuh tempo", tone: "danger" };
    }
    return { label: "Aktif berbayar", tone: "success" };
  }

  const trialEndsMs = new Date(subscription.trial_ends_at).getTime();
  if (Number.isFinite(trialEndsMs) && trialEndsMs < nowMs) {
    return { label: "Uji coba berakhir", tone: "danger" };
  }
  return { label: "Masa uji coba", tone: "warning" };
}

export function describeInvitationState(
  invitation: InvitationSummary,
  nowMs = Date.now(),
): BadgeDisplay {
  if (invitation.accepted_by) {
    return { label: "Diterima", tone: "success" };
  }
  if (invitation.revoked_at) {
    return { label: "Dicabut", tone: "neutral" };
  }
  const expiresMs = new Date(invitation.expires_at).getTime();
  if (Number.isFinite(expiresMs) && expiresMs <= nowMs) {
    return { label: "Kedaluwarsa", tone: "danger" };
  }
  return { label: "Menunggu diterima", tone: "warning" };
}

export function badgeToneClasses(tone: BadgeDisplay["tone"]): string {
  switch (tone) {
    case "success":
      return "border-[var(--success)]/35 bg-[var(--success)]/10 text-[var(--success)]";
    case "danger":
      return "border-[var(--danger)]/40 bg-[var(--danger)]/10 text-[var(--danger)]";
    case "warning":
      return "border-[var(--primary-border)]/45 bg-[var(--primary)]/25 text-[var(--text)]";
    case "neutral":
    default:
      return "border-[var(--divider)] bg-[var(--canvas)] text-[var(--secondary)]";
  }
}
