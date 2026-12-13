"use client";

import { useCallback, useEffect, useState } from "react";
import type { OwnerAccessStatus } from "@/features/merchants/outlets-view";
import { requestJson } from "@/shared/client/api";
import type {
  MerchantDetail,
  MerchantListItem,
} from "@/shared/client/onboarding-types";
import type { ProgramDetail } from "@/shared/client/program-types";

export interface UseOwnerProgramState {
  loadState: "loading" | "empty" | "error" | "full";
  loadError: string;
  ownerMerchants: MerchantListItem[];
  selectedMerchantId: string;
  merchantDetail: MerchantDetail | null;
  program: ProgramDetail | null;
  selectMerchant: (merchantId: string) => void;
  reload: () => Promise<void>;
  setProgram: (next: ProgramDetail | null) => void;
}

export function useOwnerProgram(
  accessStatus: OwnerAccessStatus,
): UseOwnerProgramState {
  const [loadState, setLoadState] = useState<
    "loading" | "empty" | "error" | "full"
  >(accessStatus === "authorized" ? "loading" : "empty");
  const [loadError, setLoadError] = useState("");
  const [ownerMerchants, setOwnerMerchants] = useState<MerchantListItem[]>([]);
  const [selectedMerchantId, setSelectedMerchantId] = useState("");
  const [merchantDetail, setMerchantDetail] = useState<MerchantDetail | null>(
    null,
  );
  const [program, setProgram] = useState<ProgramDetail | null>(null);

  const fetchMerchantAndProgram = useCallback(async (merchantId: string) => {
    const detailRes = await requestJson<MerchantDetail>(
      `/api/v1/merchants/${encodeURIComponent(merchantId)}`,
    );
    if (!detailRes.ok) {
      setLoadError(detailRes.message);
      setLoadState("error");
      return;
    }

    setMerchantDetail(detailRes.data);

    if (!detailRes.data.program_id) {
      setProgram(null);
      setLoadState("full");
      return;
    }

    const programRes = await requestJson<ProgramDetail>(
      `/api/v1/programs/${encodeURIComponent(detailRes.data.program_id)}`,
    );
    if (!programRes.ok) {
      setLoadError(programRes.message);
      setLoadState("error");
      return;
    }

    setProgram(programRes.data);
    setLoadState("full");
  }, []);

  const fetchInitial = useCallback(async () => {
    const listRes = await requestJson<MerchantListItem[]>("/api/v1/merchants");
    if (!listRes.ok) {
      setLoadError(listRes.message);
      setLoadState("error");
      return;
    }

    const owned = listRes.data.filter((item) => item.role === "owner");
    setOwnerMerchants(owned);
    const first = owned[0];
    if (!first) {
      setMerchantDetail(null);
      setProgram(null);
      setLoadState("empty");
      return;
    }

    setSelectedMerchantId(first.id);
    await fetchMerchantAndProgram(first.id);
  }, [fetchMerchantAndProgram]);

  useEffect(() => {
    if (accessStatus !== "authorized") {
      return;
    }
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        void fetchInitial();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [accessStatus, fetchInitial]);

  const selectMerchant = useCallback(
    (merchantId: string) => {
      setSelectedMerchantId(merchantId);
      setLoadState("loading");
      setLoadError("");
      void fetchMerchantAndProgram(merchantId);
    },
    [fetchMerchantAndProgram],
  );

  const reload = useCallback(async () => {
    setLoadState("loading");
    setLoadError("");
    if (selectedMerchantId) {
      await fetchMerchantAndProgram(selectedMerchantId);
    } else {
      await fetchInitial();
    }
  }, [fetchInitial, fetchMerchantAndProgram, selectedMerchantId]);

  return {
    loadState,
    loadError,
    ownerMerchants,
    selectedMerchantId,
    merchantDetail,
    program,
    selectMerchant,
    reload,
    setProgram,
  };
}
