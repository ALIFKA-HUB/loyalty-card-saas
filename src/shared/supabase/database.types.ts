export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      audit_events: {
        Row: {
          action: string
          actor_id: string | null
          created_at: string
          detail: NonNullable<Json>
          entity_id: string
          entity_type: string
          id: string
          merchant_id: string | null
          outlet_id: string | null
          request_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id?: string | null
          created_at?: string
          detail?: NonNullable<Json>
          entity_id: string
          entity_type: string
          id?: string
          merchant_id?: string | null
          outlet_id?: string | null
          request_id: string
        }
        Update: {
          action?: string
          actor_id?: string | null
          created_at?: string
          detail?: NonNullable<Json>
          entity_id?: string
          entity_type?: string
          id?: string
          merchant_id?: string | null
          outlet_id?: string | null
          request_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "audit_events_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "audit_events_outlet_merchant_fkey"
            columns: ["merchant_id", "outlet_id"]
            isOneToOne: false
            referencedRelation: "outlets"
            referencedColumns: ["merchant_id", "id"]
          },
        ]
      }
      idempotency_keys: {
        Row: {
          action: string
          actor_id: string
          created_at: string
          expires_at: string
          id: string
          key: string
          request_hash: string
          response: NonNullable<Json>
          status: number
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id: string
          created_at?: string
          expires_at?: string
          id?: string
          key: string
          request_hash: string
          response: NonNullable<Json>
          status: number
        }
        Update: {
          action?: string
          actor_id?: string
          created_at?: string
          expires_at?: string
          id?: string
          key?: string
          request_hash?: string
          response?: NonNullable<Json>
          status?: number
        }
        Relationships: []
      }
      invitations: {
        Row: {
          accepted_by: string | null
          created_at: string
          email_normalized: string
          expires_at: string
          id: string
          merchant_id: string
          outlet_id: string | null
          revoked_at: string | null
          role: string
          token_hash: string
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          accepted_by?: string | null
          created_at?: string
          email_normalized: string
          expires_at: string
          id?: string
          merchant_id: string
          outlet_id?: string | null
          revoked_at?: string | null
          role: string
          token_hash: string
          updated_at?: string
          version?: number
        }
        Update: {
          accepted_by?: string | null
          created_at?: string
          email_normalized?: string
          expires_at?: string
          id?: string
          merchant_id?: string
          outlet_id?: string | null
          revoked_at?: string | null
          role?: string
          token_hash?: string
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "invitations_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invitations_outlet_merchant_fkey"
            columns: ["merchant_id", "outlet_id"]
            isOneToOne: false
            referencedRelation: "outlets"
            referencedColumns: ["merchant_id", "id"]
          },
        ]
      }
      ledger_entries: {
        Row: {
          balance_after: number
          created_at: string
          delta: number
          id: string
          kind: string
          membership_id: string
          merge_id: string | null
          sequence: number
          transaction_id: string | null
        }
        ComputedFields: never
        Insert: {
          balance_after: number
          created_at?: string
          delta: number
          id?: string
          kind: string
          membership_id: string
          merge_id?: string | null
          sequence: number
          transaction_id?: string | null
        }
        Update: {
          balance_after?: number
          created_at?: string
          delta?: number
          id?: string
          kind?: string
          membership_id?: string
          merge_id?: string | null
          sequence?: number
          transaction_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ledger_entries_membership_id_fkey"
            columns: ["membership_id"]
            isOneToOne: false
            referencedRelation: "memberships"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ledger_entries_merge_id_fkey"
            columns: ["merge_id"]
            isOneToOne: false
            referencedRelation: "merge_intents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ledger_entries_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      memberships: {
        Row: {
          balance: number
          created_at: string
          id: string
          last_activity_at: string
          merchant_id: string
          merged_into_id: string | null
          program_id: string
          updated_at: string
          version: number
          wallet_id: string
        }
        ComputedFields: never
        Insert: {
          balance?: number
          created_at?: string
          id?: string
          last_activity_at?: string
          merchant_id: string
          merged_into_id?: string | null
          program_id: string
          updated_at?: string
          version?: number
          wallet_id: string
        }
        Update: {
          balance?: number
          created_at?: string
          id?: string
          last_activity_at?: string
          merchant_id?: string
          merged_into_id?: string | null
          program_id?: string
          updated_at?: string
          version?: number
          wallet_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "memberships_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memberships_merged_into_id_fkey"
            columns: ["merged_into_id"]
            isOneToOne: false
            referencedRelation: "memberships"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memberships_program_merchant_fkey"
            columns: ["merchant_id", "program_id"]
            isOneToOne: false
            referencedRelation: "programs"
            referencedColumns: ["merchant_id", "id"]
          },
          {
            foreignKeyName: "memberships_wallet_id_fkey"
            columns: ["wallet_id"]
            isOneToOne: false
            referencedRelation: "wallets"
            referencedColumns: ["id"]
          },
        ]
      }
      merchants: {
        Row: {
          closing_at: string | null
          closing_outlet_id: string | null
          created_at: string
          id: string
          name: string
          redeem_until: string | null
          slug: string
          state: string
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          closing_at?: string | null
          closing_outlet_id?: string | null
          created_at?: string
          id?: string
          name: string
          redeem_until?: string | null
          slug: string
          state?: string
          updated_at?: string
          version?: number
        }
        Update: {
          closing_at?: string | null
          closing_outlet_id?: string | null
          created_at?: string
          id?: string
          name?: string
          redeem_until?: string | null
          slug?: string
          state?: string
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "merchants_closing_outlet_fkey"
            columns: ["id", "closing_outlet_id"]
            isOneToOne: false
            referencedRelation: "outlets"
            referencedColumns: ["merchant_id", "id"]
          },
        ]
      }
      merge_intents: {
        Row: {
          created_at: string
          expires_at: string
          guest_wallet_id: string
          id: string
          proof_hash: string
          snapshot: Json | null
          state: string
          target_wallet_id: string | null
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          expires_at: string
          guest_wallet_id: string
          id?: string
          proof_hash: string
          snapshot?: Json | null
          state?: string
          target_wallet_id?: string | null
          updated_at?: string
          version?: number
        }
        Update: {
          created_at?: string
          expires_at?: string
          guest_wallet_id?: string
          id?: string
          proof_hash?: string
          snapshot?: Json | null
          state?: string
          target_wallet_id?: string | null
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "merge_intents_guest_wallet_id_fkey"
            columns: ["guest_wallet_id"]
            isOneToOne: false
            referencedRelation: "wallets"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "merge_intents_target_wallet_id_fkey"
            columns: ["target_wallet_id"]
            isOneToOne: false
            referencedRelation: "wallets"
            referencedColumns: ["id"]
          },
        ]
      }
      outlets: {
        Row: {
          created_at: string
          id: string
          merchant_id: string
          name: string
          state: string
          timezone: string
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          merchant_id: string
          name: string
          state?: string
          timezone: string
          updated_at?: string
          version?: number
        }
        Update: {
          created_at?: string
          id?: string
          merchant_id?: string
          name?: string
          state?: string
          timezone?: string
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "outlets_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "merchants"
            referencedColumns: ["id"]
          },
        ]
      }
      payments: {
        Row: {
          admin_id: string
          amount_idr: number
          covers_until: string
          created_at: string
          id: string
          outlet_id: string
          paid_at: string
          reference: string
        }
        ComputedFields: never
        Insert: {
          admin_id: string
          amount_idr: number
          covers_until: string
          created_at?: string
          id?: string
          outlet_id: string
          paid_at: string
          reference: string
        }
        Update: {
          admin_id?: string
          amount_idr?: number
          covers_until?: string
          created_at?: string
          id?: string
          outlet_id?: string
          paid_at?: string
          reference?: string
        }
        Relationships: [
          {
            foreignKeyName: "payments_outlet_id_fkey"
            columns: ["outlet_id"]
            isOneToOne: false
            referencedRelation: "outlets"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_admins: {
        Row: {
          active: boolean
          created_at: string
          id: string
          updated_at: string
          user_id: string
          version: number
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          id?: string
          updated_at?: string
          user_id: string
          version?: number
        }
        Update: {
          active?: boolean
          created_at?: string
          id?: string
          updated_at?: string
          user_id?: string
          version?: number
        }
        Relationships: []
      }
      programs: {
        Row: {
          brand: NonNullable<Json>
          created_at: string
          id: string
          locked_at: string | null
          merchant_id: string
          mode: string
          published_at: string | null
          step_idr: number | null
          terms: string
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          brand?: NonNullable<Json>
          created_at?: string
          id?: string
          locked_at?: string | null
          merchant_id: string
          mode: string
          published_at?: string | null
          step_idr?: number | null
          terms: string
          updated_at?: string
          version?: number
        }
        Update: {
          brand?: NonNullable<Json>
          created_at?: string
          id?: string
          locked_at?: string | null
          merchant_id?: string
          mode?: string
          published_at?: string | null
          step_idr?: number | null
          terms?: string
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "programs_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: true
            referencedRelation: "merchants"
            referencedColumns: ["id"]
          },
        ]
      }
      rate_buckets: {
        Row: {
          action: string
          attempts: number
          created_at: string
          id: string
          scope_hash: string
          updated_at: string
          window_start: string
        }
        ComputedFields: never
        Insert: {
          action: string
          attempts?: number
          created_at?: string
          id?: string
          scope_hash: string
          updated_at?: string
          window_start: string
        }
        Update: {
          action?: string
          attempts?: number
          created_at?: string
          id?: string
          scope_hash?: string
          updated_at?: string
          window_start?: string
        }
        Relationships: []
      }
      review_cases: {
        Row: {
          created_at: string
          id: string
          opened_by: string
          reason: string
          resolution: string | null
          resolved_at: string | null
          resolved_by: string | null
          state: string
          transaction_id: string
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          opened_by: string
          reason: string
          resolution?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          state?: string
          transaction_id: string
          updated_at?: string
          version?: number
        }
        Update: {
          created_at?: string
          id?: string
          opened_by?: string
          reason?: string
          resolution?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          state?: string
          transaction_id?: string
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "review_cases_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: true
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      rewards: {
        Row: {
          active: boolean
          cost: number
          created_at: string
          discount_idr: number | null
          id: string
          kind: string
          name: string
          program_id: string
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          cost: number
          created_at?: string
          discount_idr?: number | null
          id?: string
          kind: string
          name: string
          program_id: string
          updated_at?: string
          version?: number
        }
        Update: {
          active?: boolean
          cost?: number
          created_at?: string
          discount_idr?: number | null
          id?: string
          kind?: string
          name?: string
          program_id?: string
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "rewards_program_id_fkey"
            columns: ["program_id"]
            isOneToOne: false
            referencedRelation: "programs"
            referencedColumns: ["id"]
          },
        ]
      }
      scan_sessions: {
        Row: {
          claim_until: string | null
          claimed_by: string | null
          code_hash: string
          cost: number | null
          created_at: string
          expires_at: string
          id: string
          membership_id: string
          merchant_id: string
          outlet_id: string | null
          purpose: string
          reward_id: string | null
          reward_version: number | null
          state: string
          token_hash: string
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          claim_until?: string | null
          claimed_by?: string | null
          code_hash: string
          cost?: number | null
          created_at?: string
          expires_at: string
          id?: string
          membership_id: string
          merchant_id: string
          outlet_id?: string | null
          purpose: string
          reward_id?: string | null
          reward_version?: number | null
          state?: string
          token_hash: string
          updated_at?: string
          version?: number
        }
        Update: {
          claim_until?: string | null
          claimed_by?: string | null
          code_hash?: string
          cost?: number | null
          created_at?: string
          expires_at?: string
          id?: string
          membership_id?: string
          merchant_id?: string
          outlet_id?: string | null
          purpose?: string
          reward_id?: string | null
          reward_version?: number | null
          state?: string
          token_hash?: string
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "scan_sessions_membership_merchant_fkey"
            columns: ["merchant_id", "membership_id"]
            isOneToOne: false
            referencedRelation: "memberships"
            referencedColumns: ["merchant_id", "id"]
          },
          {
            foreignKeyName: "scan_sessions_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scan_sessions_outlet_merchant_fkey"
            columns: ["merchant_id", "outlet_id"]
            isOneToOne: false
            referencedRelation: "outlets"
            referencedColumns: ["merchant_id", "id"]
          },
          {
            foreignKeyName: "scan_sessions_reward_id_fkey"
            columns: ["reward_id"]
            isOneToOne: false
            referencedRelation: "rewards"
            referencedColumns: ["id"]
          },
        ]
      }
      staff: {
        Row: {
          active: boolean
          created_at: string
          id: string
          merchant_id: string
          outlet_id: string | null
          role: string
          updated_at: string
          user_id: string
          version: number
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          id?: string
          merchant_id: string
          outlet_id?: string | null
          role: string
          updated_at?: string
          user_id: string
          version?: number
        }
        Update: {
          active?: boolean
          created_at?: string
          id?: string
          merchant_id?: string
          outlet_id?: string | null
          role?: string
          updated_at?: string
          user_id?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "staff_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_outlet_merchant_fkey"
            columns: ["merchant_id", "outlet_id"]
            isOneToOne: false
            referencedRelation: "outlets"
            referencedColumns: ["merchant_id", "id"]
          },
        ]
      }
      subscriptions: {
        Row: {
          created_at: string
          id: string
          monthly_idr: number
          outlet_id: string
          paid_until: string | null
          state: string
          trial_ends_at: string
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          monthly_idr: number
          outlet_id: string
          paid_until?: string | null
          state?: string
          trial_ends_at: string
          updated_at?: string
          version?: number
        }
        Update: {
          created_at?: string
          id?: string
          monthly_idr?: number
          outlet_id?: string
          paid_until?: string | null
          state?: string
          trial_ends_at?: string
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "subscriptions_outlet_id_fkey"
            columns: ["outlet_id"]
            isOneToOne: true
            referencedRelation: "outlets"
            referencedColumns: ["id"]
          },
        ]
      }
      transactions: {
        Row: {
          actor_id: string
          business_date: string
          created_at: string
          earned: number
          eligible_idr: number | null
          eligible_items: number | null
          id: string
          kind: string
          membership_id: string
          merchant_id: string
          occurred_at: string
          outlet_id: string
          paid: boolean
          reason: string | null
          receipt: string | null
          reversal_of: string | null
          reward_id: string | null
          scan_id: string | null
          snapshot: NonNullable<Json>
          spent: number
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          business_date: string
          created_at?: string
          earned: number
          eligible_idr?: number | null
          eligible_items?: number | null
          id?: string
          kind: string
          membership_id: string
          merchant_id: string
          occurred_at?: string
          outlet_id: string
          paid: boolean
          reason?: string | null
          receipt?: string | null
          reversal_of?: string | null
          reward_id?: string | null
          scan_id?: string | null
          snapshot: NonNullable<Json>
          spent: number
          updated_at?: string
          version?: number
        }
        Update: {
          actor_id?: string
          business_date?: string
          created_at?: string
          earned?: number
          eligible_idr?: number | null
          eligible_items?: number | null
          id?: string
          kind?: string
          membership_id?: string
          merchant_id?: string
          occurred_at?: string
          outlet_id?: string
          paid?: boolean
          reason?: string | null
          receipt?: string | null
          reversal_of?: string | null
          reward_id?: string | null
          scan_id?: string | null
          snapshot?: NonNullable<Json>
          spent?: number
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "transactions_membership_id_fkey"
            columns: ["membership_id"]
            isOneToOne: false
            referencedRelation: "memberships"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transactions_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transactions_merchant_membership_fk"
            columns: ["merchant_id", "membership_id"]
            isOneToOne: false
            referencedRelation: "memberships"
            referencedColumns: ["merchant_id", "id"]
          },
          {
            foreignKeyName: "transactions_merchant_outlet_fk"
            columns: ["merchant_id", "outlet_id"]
            isOneToOne: false
            referencedRelation: "outlets"
            referencedColumns: ["merchant_id", "id"]
          },
          {
            foreignKeyName: "transactions_reversal_of_fkey"
            columns: ["reversal_of"]
            isOneToOne: true
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transactions_reward_id_fkey"
            columns: ["reward_id"]
            isOneToOne: false
            referencedRelation: "rewards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transactions_scan_id_fkey"
            columns: ["scan_id"]
            isOneToOne: true
            referencedRelation: "scan_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      wallets: {
        Row: {
          created_at: string
          id: string
          merged_into_id: string | null
          state: string
          updated_at: string
          user_id: string
          version: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          merged_into_id?: string | null
          state?: string
          updated_at?: string
          user_id: string
          version?: number
        }
        Update: {
          created_at?: string
          id?: string
          merged_into_id?: string | null
          state?: string
          updated_at?: string
          user_id?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "wallets_merged_into_id_fkey"
            columns: ["merged_into_id"]
            isOneToOne: false
            referencedRelation: "wallets"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      _build_program_detail: { Args: { p_program_id: string }; Returns: Json }
      _build_wallet_card: { Args: { p_membership_id: string }; Returns: Json }
      _cohort_membership_outcomes: {
        Args: { p_merchant_id?: string }
        Returns: {
          day0: string
          final_membership_id: string
          first_occurred_at: string
          first_outlet_id: string
          first_outlet_tz: string
          has_returned: boolean
          is_matured: boolean
          merchant_id: string
          ready_at: string
        }[]
      }
      _compute_merge_snapshot: {
        Args: { p_guest_wallet_id: string; p_target_wallet_id: string }
        Returns: Json
      }
      _idempotency_lookup: {
        Args: {
          p_action: string
          p_actor_id: string
          p_key: string
          p_request_hash: string
        }
        Returns: Json
      }
      _rate_bucket_consume: {
        Args: {
          p_action: string
          p_increment?: boolean
          p_limit: number
          p_scope_hash: string
          p_window_seconds: number
        }
        Returns: Json
      }
      can_operate: { Args: { p_outlet_id: string }; Returns: boolean }
      can_subscribe_scan: { Args: { p_topic: string }; Returns: boolean }
      is_owner: { Args: { p_merchant_id: string }; Returns: boolean }
      is_platform_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
      rpc_accept_invitation: {
        Args: {
          p_idempotency_key: string
          p_request_hash: string
          p_request_id: string
          p_token_hash: string
        }
        Returns: Json
      }
      rpc_admin_create_merchant: {
        Args: {
          p_idempotency_key: string
          p_name: string
          p_owner_email: string
          p_request_hash: string
          p_request_id: string
          p_slug: string
          p_token_hash: string
        }
        Returns: Json
      }
      rpc_admin_list_cases: {
        Args: {
          p_cursor_created_at?: string
          p_cursor_id?: string
          p_limit?: number
          p_state?: string
        }
        Returns: Json
      }
      rpc_admin_list_merchants: {
        Args: {
          p_cursor_created_at?: string
          p_cursor_id?: string
          p_limit?: number
          p_state?: string
        }
        Returns: Json
      }
      rpc_admin_pilot_cohort: { Args: { p_cohort?: number }; Returns: Json }
      rpc_admin_record_payment: {
        Args: {
          p_amount_idr: number
          p_covers_until: string
          p_idempotency_key: string
          p_outlet_id: string
          p_paid_at: string
          p_reference: string
          p_request_hash: string
          p_request_id: string
        }
        Returns: Json
      }
      rpc_admin_reissue_invitation: {
        Args: {
          p_idempotency_key: string
          p_invitation_id: string
          p_request_hash: string
          p_request_id: string
          p_token_hash: string
        }
        Returns: Json
      }
      rpc_admin_resolve_case: {
        Args: {
          p_case_id: string
          p_idempotency_key: string
          p_request_hash: string
          p_request_id?: string
          p_resolution: string
          p_version: number
        }
        Returns: Json
      }
      rpc_admin_set_outlet_subscription: {
        Args: {
          p_idempotency_key: string
          p_monthly_idr: number
          p_outlet_id: string
          p_request_hash: string
          p_request_id: string
          p_trial_ends_at: string
        }
        Returns: Json
      }
      rpc_admin_stop_outlet: {
        Args: {
          p_closing_outlet_id?: string
          p_idempotency_key?: string
          p_outlet_id: string
          p_reason: string
          p_request_hash?: string
          p_request_id?: string
        }
        Returns: Json
      }
      rpc_get_merchant_detail: {
        Args: { p_merchant_id: string }
        Returns: Json
      }
      rpc_get_public_program_by_slug: {
        Args: { p_slug: string }
        Returns: Json
      }
      rpc_list_staff_merchants: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      rpc_owner_create_cashier_invite: {
        Args: {
          p_email: string
          p_idempotency_key: string
          p_merchant_id: string
          p_outlet_id: string
          p_request_hash: string
          p_request_id: string
          p_token_hash: string
        }
        Returns: Json
      }
      rpc_owner_create_outlet: {
        Args: {
          p_idempotency_key: string
          p_merchant_id: string
          p_name: string
          p_request_hash: string
          p_request_id: string
          p_timezone: string
        }
        Returns: Json
      }
      rpc_owner_create_program: {
        Args: {
          p_idempotency_key?: string
          p_merchant_id: string
          p_mode: string
          p_request_hash?: string
          p_request_id?: string
          p_step_idr?: number
          p_terms?: string
        }
        Returns: Json
      }
      rpc_owner_create_reward: {
        Args: {
          p_cost: number
          p_discount_idr?: number
          p_idempotency_key?: string
          p_kind: string
          p_name: string
          p_program_id: string
          p_request_hash?: string
          p_request_id?: string
        }
        Returns: Json
      }
      rpc_owner_get_program: { Args: { p_program_id: string }; Returns: Json }
      rpc_owner_list_transactions: {
        Args: {
          p_cursor_id?: string
          p_cursor_occurred_at?: string
          p_from?: string
          p_limit?: number
          p_merchant_id: string
          p_outlet_id?: string
          p_receipt?: string
          p_to?: string
        }
        Returns: Json
      }
      rpc_owner_merchant_report: {
        Args: { p_merchant_id: string; p_month?: string; p_outlet_id?: string }
        Returns: Json
      }
      rpc_owner_publish_program: {
        Args: {
          p_idempotency_key: string
          p_program_id: string
          p_request_hash: string
          p_request_id: string
          p_version: number
        }
        Returns: Json
      }
      rpc_owner_update_outlet: {
        Args: {
          p_idempotency_key: string
          p_merchant_id: string
          p_name: string
          p_outlet_id: string
          p_request_hash: string
          p_request_id: string
          p_version: number
        }
        Returns: Json
      }
      rpc_owner_update_program: {
        Args: {
          p_brand?: Json
          p_idempotency_key?: string
          p_mode?: string
          p_program_id: string
          p_request_hash?: string
          p_request_id?: string
          p_step_idr?: number
          p_terms?: string
          p_version: number
        }
        Returns: Json
      }
      rpc_owner_update_reward: {
        Args: {
          p_active?: boolean
          p_cost?: number
          p_discount_idr?: number
          p_idempotency_key?: string
          p_name?: string
          p_program_id: string
          p_request_hash?: string
          p_request_id?: string
          p_reward_id: string
          p_version: number
        }
        Returns: Json
      }
      rpc_owner_update_staff_status: {
        Args: {
          p_active: boolean
          p_idempotency_key: string
          p_merchant_id: string
          p_request_hash: string
          p_request_id: string
          p_staff_id: string
          p_version: number
        }
        Returns: Json
      }
      rpc_reconcile_balances: {
        Args: Record<PropertyKey, never>
        Returns: {
          actual: number
          detail: string
          difference: number
          expected: number
          kind: string
          membership_id: string
          merchant_id: string
          reference_id: string
        }[]
      }
      rpc_scan_cancel: {
        Args: { p_request_id?: string; p_scan_id: string }
        Returns: Json
      }
      rpc_scan_claim: {
        Args: {
          p_code_hash?: string
          p_input_error_code?: string
          p_input_error_field?: string
          p_input_error_message?: string
          p_outlet_id: string
          p_request_id?: string
          p_token_hash?: string
        }
        Returns: Json
      }
      rpc_scan_get_active_for_card: {
        Args: { p_membership_id: string }
        Returns: Json
      }
      rpc_scan_get_claimed_for_cashier: {
        Args: { p_scan_id: string }
        Returns: Json
      }
      rpc_scan_get_status: { Args: { p_scan_id: string }; Returns: Json }
      rpc_scan_issue: {
        Args: {
          p_code_hashes: string[]
          p_idempotency_key?: string
          p_membership_id: string
          p_purpose: string
          p_request_hash?: string
          p_request_id?: string
          p_reward_id?: string
          p_reward_version?: number
          p_token_hash: string
        }
        Returns: Json
      }
      rpc_tx_commit_sale: {
        Args: {
          p_idempotency_key: string
          p_purchase: Json
          p_receipt: string
          p_request_hash: string
          p_request_id?: string
          p_scan_id: string
        }
        Returns: Json
      }
      rpc_tx_get_detail: { Args: { p_transaction_id: string }; Returns: Json }
      rpc_tx_late_claim: {
        Args: {
          p_idempotency_key?: string
          p_occurred_at: string
          p_outlet_id?: string
          p_purchase: Json
          p_reason: string
          p_receipt: string
          p_request_hash?: string
          p_request_id?: string
          p_scan_id: string
        }
        Returns: Json
      }
      rpc_tx_reverse: {
        Args: {
          p_idempotency_key: string
          p_reason: string
          p_request_hash: string
          p_request_id?: string
          p_transaction_id: string
        }
        Returns: Json
      }
      rpc_wallet_bind_merge_intent: {
        Args: { p_intent_id: string; p_proof_hash: string }
        Returns: Json
      }
      rpc_wallet_cancel_merge: {
        Args: {
          p_idempotency_key?: string
          p_intent_id: string
          p_proof_hash: string
          p_request_hash?: string
          p_request_id?: string
        }
        Returns: Json
      }
      rpc_wallet_card_history: {
        Args: {
          p_cursor_id?: string
          p_cursor_occurred_at?: string
          p_limit?: number
          p_membership_id: string
        }
        Returns: Json
      }
      rpc_wallet_confirm_merge: {
        Args: {
          p_idempotency_key?: string
          p_intent_id: string
          p_proof_hash: string
          p_request_hash?: string
          p_request_id?: string
          p_version: number
        }
        Returns: Json
      }
      rpc_wallet_create_merge_intent: {
        Args: {
          p_idempotency_key?: string
          p_proof_hash: string
          p_request_hash?: string
          p_request_id?: string
        }
        Returns: Json
      }
      rpc_wallet_get_card: { Args: { p_membership_id: string }; Returns: Json }
      rpc_wallet_get_merge_preview: {
        Args: { p_intent_id: string; p_proof_hash: string }
        Returns: Json
      }
      rpc_wallet_join_card: {
        Args: {
          p_idempotency_key?: string
          p_request_hash?: string
          p_request_id?: string
          p_slug: string
        }
        Returns: Json
      }
      rpc_wallet_list_cards: { Args: Record<PropertyKey, never>; Returns: Json }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
