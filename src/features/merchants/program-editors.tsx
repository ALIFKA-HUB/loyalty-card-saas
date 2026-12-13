"use client";

import {
  CheckCircleIcon,
  GiftIcon,
  LockSimpleIcon,
  PaintBrushIcon,
  PencilSimpleIcon,
  PlusIcon,
  UploadSimpleIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import {
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactElement,
} from "react";
import {
  createIdempotencyKey,
  requestFormData,
  requestJson,
} from "@/shared/client/api";
import { formatRupiah } from "@/shared/client/format";
import { badgeToneClasses } from "@/shared/client/onboarding-types";
import {
  BRAND_COLOR_PRESETS,
  describeProgramMode,
  describeRewardKind,
  evaluateCardColorContrast,
  FOIL_OPTIONS,
  MODE_OPTIONS,
  REWARD_KIND_OPTIONS,
  simulateProgramEarn,
  STAMP_ICON_OPTIONS,
  unitLabelForMode,
  type BrandFoil,
  type ProgramBrand,
  type ProgramDetail,
  type ProgramMode,
  type ProgramReward,
  type RewardKind,
  type StampIcon,
  type UploadLogoResult,
} from "@/shared/client/program-types";
import { DualCardPreview } from "@/features/merchants/card-preview";
import { Action } from "@/shared/ui/action";
import { Field } from "@/shared/ui/field";
import { SelectField } from "@/shared/ui/select-field";
import { StatusBanner } from "@/shared/ui/status-banner";

const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const ALLOWED_LOGO_TYPES = new Set(["image/png", "image/webp"]);

function parsePositiveInt(raw: string): number | null {
  const cleaned = raw.replace(/\D+/g, "");
  if (!cleaned) {
    return null;
  }
  const value = Number.parseInt(cleaned, 10);
  if (!Number.isSafeInteger(value) || value <= 0) {
    return null;
  }
  return value;
}

export interface RulesEditorSectionProps {
  merchantId: string;
  program: ProgramDetail | null;
  onSaved: (updated: ProgramDetail) => void;
}

export function RulesEditorSection({
  merchantId,
  program,
  onSaved,
}: RulesEditorSectionProps): ReactElement {
  const isLocked = Boolean(program?.locked_at);

  const [mode, setMode] = useState<ProgramMode>(
    program?.mode ?? "stamp_receipt",
  );
  const [stepIdrInput, setStepIdrInput] = useState<string>(
    program?.step_idr ? String(program.step_idr) : "5000",
  );
  const [termsInput, setTermsInput] = useState<string>(
    program?.terms ?? "Berlaku untuk pembelian langsung di outlet aktif.",
  );

  const [simItemInput, setSimItemInput] = useState("3");
  const [simIdrInput, setSimIdrInput] = useState("27000");

  const [stepError, setStepError] = useState<string | undefined>();
  const [termsError, setTermsError] = useState<string | undefined>();
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [savedIndicator, setSavedIndicator] = useState<boolean>(
    Boolean(program),
  );
  const [pending, setPending] = useState(false);
  const saveKeyRef = useRef<string>("");

  const parsedStepIdr =
    mode === "points" ? parsePositiveInt(stepIdrInput) : null;
  const simSampleInput =
    mode === "stamp_item"
      ? (parsePositiveInt(simItemInput) ?? 0)
      : mode === "points"
        ? (parsePositiveInt(simIdrInput) ?? 0)
        : 1;
  const simulatedEarned = simulateProgramEarn(
    mode,
    parsedStepIdr,
    simSampleInput,
  );
  const unitLabel = unitLabelForMode(mode);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (pending) {
      return;
    }

    setStepError(undefined);
    setTermsError(undefined);
    setBannerError(null);

    const trimmedTerms = termsInput.trim();
    if (trimmedTerms.length < 3) {
      setTermsError("Tuliskan syarat dan ketentuan minimal 3 karakter.");
      return;
    }

    let validatedStep: number | null = null;
    if (mode === "points") {
      const candidate = parsePositiveInt(stepIdrInput);
      if (!candidate || candidate < 1 || candidate > 100_000_000) {
        setStepError(
          "Kelipatan rupiah wajib diisi bilangan bulat positif (Rp1–Rp100.000.000).",
        );
        return;
      }
      validatedStep = candidate;
    }

    if (!saveKeyRef.current) {
      saveKeyRef.current = createIdempotencyKey();
    }

    setPending(true);
    const res = program
      ? await requestJson<ProgramDetail>(
          `/api/v1/programs/${encodeURIComponent(program.id)}`,
          {
            method: "PATCH",
            body: isLocked
              ? {
                  version: program.version,
                  terms: trimmedTerms,
                }
              : {
                  version: program.version,
                  mode,
                  step_idr: mode === "points" ? validatedStep : null,
                  terms: trimmedTerms,
                },
            idempotencyKey: saveKeyRef.current,
          },
        )
      : await requestJson<ProgramDetail>("/api/v1/programs", {
          method: "POST",
          body: {
            merchant_id: merchantId,
            mode,
            step_idr: mode === "points" ? validatedStep : null,
            terms: trimmedTerms,
          },
          idempotencyKey: saveKeyRef.current,
        });
    setPending(false);

    if (!res.ok) {
      if (res.fields?.step_idr) {
        setStepError(res.fields.step_idr);
      } else if (res.fields?.terms) {
        setTermsError(res.fields.terms);
      } else {
        setBannerError(res.message);
      }
      if (!res.retryable) {
        saveKeyRef.current = "";
      }
      return;
    }

    saveKeyRef.current = "";
    setSavedIndicator(true);
    onSaved(res.data);
  }

  return (
    <section
      aria-labelledby="rules-section-heading"
      className="flex flex-col gap-5 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2
            id="rules-section-heading"
            className="type-section-title text-[var(--text)]"
          >
            Aturan perolehan
          </h2>
          <p className="type-caption text-[var(--secondary)]">
            Pilih cara pelanggan mengumpulkan stamp atau poin saat bertransaksi
            di kasir.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isLocked ? (
            <span
              className={[
                "type-caption inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-semibold",
                badgeToneClasses("warning"),
              ].join(" ")}
            >
              <LockSimpleIcon size={15} weight="regular" aria-hidden="true" />
              <span>Aturan terkunci</span>
            </span>
          ) : null}

          {savedIndicator ? (
            <span
              className={[
                "type-caption inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-semibold",
                badgeToneClasses("success"),
              ].join(" ")}
            >
              <CheckCircleIcon size={15} weight="regular" aria-hidden="true" />
              <span>
                {program?.published_at ? "Aturan tersimpan" : "Draf tersimpan"}
              </span>
            </span>
          ) : null}
        </div>
      </div>

      {isLocked ? (
        <div className="flex items-start gap-2.5 rounded-[14px] border border-[var(--divider)] bg-[var(--canvas)] p-4">
          <LockSimpleIcon
            size={20}
            weight="regular"
            aria-hidden="true"
            className="mt-0.5 shrink-0 text-[var(--text)]"
          />
          <div className="flex flex-col gap-1">
            <p className="text-[15px] leading-[22px] font-bold text-[var(--text)]">
              {describeProgramMode(mode)}
              {mode === "points" && parsedStepIdr
                ? ` (${formatRupiah(parsedStepIdr)} / poin)`
                : ""}
            </p>
            <p className="type-caption text-[var(--secondary)]">
              Aturan perolehan tidak dapat diubah setelah transaksi pelanggan
              pertama tercatat agar nilai saldo tetap konsisten. Anda masih
              dapat memperbarui syarat & ketentuan di bawah.
            </p>
          </div>
        </div>
      ) : null}

      {bannerError ? <StatusBanner tone="error" message={bannerError} /> : null}

      <form
        noValidate
        onSubmit={(event) => void handleSubmit(event)}
        className="flex flex-col gap-5"
      >
        {!isLocked ? (
          <fieldset className="flex flex-col gap-3">
            <legend className="mb-1 text-[16px] leading-[24px] font-semibold text-[var(--text)]">
              Pilih mode perolehan
            </legend>
            <div className="flex flex-col gap-2.5">
              {MODE_OPTIONS.map((option) => {
                const selected = mode === option.value;
                return (
                  <label
                    key={option.value}
                    className={[
                      "flex min-h-[52px] cursor-pointer items-start gap-3 rounded-[14px] border p-4 transition-colors duration-150",
                      selected
                        ? "border-[var(--primary-border)] bg-[var(--primary)]/20"
                        : "border-[var(--divider)] bg-[var(--canvas)] hover:border-[var(--secondary)]",
                    ].join(" ")}
                  >
                    <input
                      type="radio"
                      name="program-mode"
                      value={option.value}
                      checked={selected}
                      onChange={() => {
                        saveKeyRef.current = "";
                        setSavedIndicator(false);
                        setMode(option.value);
                        setStepError(undefined);
                      }}
                      className="mt-1 h-4 w-4 shrink-0 accent-[#211F1B]"
                    />
                    <span className="flex flex-col gap-0.5">
                      <span className="text-[16px] leading-[22px] font-bold text-[var(--text)]">
                        {option.label}
                      </span>
                      <span className="type-caption text-[var(--secondary)]">
                        {option.description}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        ) : null}

        {!isLocked && mode === "points" ? (
          <Field
            id="program-step-idr"
            label="Kelipatan belanja per 1 poin (Rp)"
            type="text"
            inputMode="numeric"
            placeholder="5000"
            value={stepIdrInput}
            error={stepError}
            hint={
              parsedStepIdr
                ? `Setiap kelipatan ${formatRupiah(parsedStepIdr)} menghasilkan 1 poin (pembulatan ke bawah).`
                : "Masukkan nominal rupiah positif minimal Rp1."
            }
            className="tabular-nums"
            onChange={(event) => {
              saveKeyRef.current = "";
              setSavedIndicator(false);
              setStepIdrInput(event.target.value);
              if (stepError) {
                setStepError(undefined);
              }
            }}
          />
        ) : null}

        <div className="flex flex-col gap-3 rounded-[16px] border border-[var(--divider)] bg-[var(--canvas)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[15px] leading-[22px] font-bold text-[var(--text)]">
              Simulasi struk pelanggan
            </span>
            <span className="tabular-nums rounded-full border border-[var(--primary-border)] bg-[var(--primary)] px-3 py-1 text-[14px] font-bold text-[var(--on-primary)]">
              {mode === "stamp_receipt"
                ? "1 transaksi → 1 stamp"
                : mode === "stamp_item"
                  ? `Coba ${simSampleInput} item → ${simulatedEarned} ${unitLabel}`
                  : `${formatRupiah(simSampleInput)} → ${simulatedEarned} ${unitLabel}`}
            </span>
          </div>

          {mode === "stamp_item" ? (
            <Field
              id="sim-item-count"
              label="Coba jumlah item berbayar"
              type="text"
              inputMode="numeric"
              value={simItemInput}
              onChange={(event) => setSimItemInput(event.target.value)}
              className="tabular-nums"
            />
          ) : mode === "points" ? (
            <Field
              id="sim-amount-idr"
              label="Coba nominal belanja bersih (Rp)"
              type="text"
              inputMode="numeric"
              value={simIdrInput}
              onChange={(event) => setSimIdrInput(event.target.value)}
              className="tabular-nums"
            />
          ) : (
            <p className="type-caption text-[var(--secondary)]">
              Setiap transaksi berbayar di outlet aktif selalu menambah 1 stamp.
            </p>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <label
            htmlFor="program-terms"
            className="text-[16px] leading-[24px] font-semibold text-[var(--text)]"
          >
            Syarat dan ketentuan singkat
          </label>
          <textarea
            id="program-terms"
            rows={3}
            value={termsInput}
            aria-invalid={termsError ? "true" : undefined}
            aria-describedby={termsError ? "program-terms-error" : undefined}
            onChange={(event) => {
              saveKeyRef.current = "";
              setSavedIndicator(false);
              setTermsInput(event.target.value);
              if (termsError) {
                setTermsError(undefined);
              }
            }}
            className={[
              "w-full rounded-[10px] border bg-[var(--surface)] px-4 py-3 text-[16px] leading-[24px] font-medium text-[var(--text)]",
              termsError
                ? "border-[var(--danger)]"
                : "border-[var(--secondary)] focus:border-[var(--text)]",
            ].join(" ")}
          />
          {termsError ? (
            <p
              id="program-terms-error"
              role="alert"
              className="type-caption flex items-start gap-1.5 text-[var(--danger)]"
            >
              <WarningCircleIcon
                size={18}
                weight="regular"
                aria-hidden="true"
                className="mt-0.5 shrink-0"
              />
              <span>{termsError}</span>
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3">
          <Action
            type="submit"
            variant="primary"
            pending={pending}
            pendingLabel="Menyimpan…"
          >
            <span>{program ? "Simpan aturan" : "Simpan draf aturan"}</span>
          </Action>
        </div>
      </form>
    </section>
  );
}

export interface RewardsEditorSectionProps {
  program: ProgramDetail;
  onUpdated: (updatedRewards: ProgramReward[]) => void;
  showOldQrNotice?: boolean;
}

export function RewardsEditorSection({
  program,
  onUpdated,
  showOldQrNotice = false,
}: RewardsEditorSectionProps): ReactElement {
  const [nameInput, setNameInput] = useState("");
  const [kindInput, setKindInput] = useState<RewardKind>("product");
  const [costInput, setCostInput] = useState("10");
  const [discountInput, setDiscountInput] = useState("");

  const [nameError, setNameError] = useState<string | undefined>();
  const [costError, setCostError] = useState<string | undefined>();
  const [discountError, setDiscountError] = useState<string | undefined>();
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [addPending, setAddPending] = useState(false);
  const addKeyRef = useRef<string>("");

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editCost, setEditCost] = useState("");
  const [editDiscount, setEditDiscount] = useState("");
  const [editPending, setEditPending] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const unitLabel = unitLabelForMode(program.mode);
  const sortedRewards = [...program.rewards].sort((a, b) => a.cost - b.cost);
  const activeCount = program.rewards.filter((r) => r.active).length;

  async function handleAddReward(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (addPending) {
      return;
    }

    const trimmedName = nameInput.trim();
    const parsedCost = parsePositiveInt(costInput);
    const parsedDiscount =
      kindInput === "discount" ? parsePositiveInt(discountInput) : null;

    setNameError(undefined);
    setCostError(undefined);
    setDiscountError(undefined);
    setBannerError(null);
    setBannerSuccess(null);

    let hasError = false;
    if (trimmedName.length < 2) {
      setNameError("Nama hadiah minimal 2 karakter.");
      hasError = true;
    }
    if (!parsedCost || parsedCost < 1 || parsedCost > 1_000_000) {
      setCostError(`Biaya hadiah harus 1–1.000.000 ${unitLabel}.`);
      hasError = true;
    }
    if (
      kindInput === "discount" &&
      (!parsedDiscount || parsedDiscount < 1 || parsedDiscount > 100_000_000)
    ) {
      setDiscountError("Nominal potongan harga wajib diisi minimal Rp1.");
      hasError = true;
    }
    if (hasError || !parsedCost) {
      return;
    }

    if (!addKeyRef.current) {
      addKeyRef.current = createIdempotencyKey();
    }

    setAddPending(true);
    const res = await requestJson<ProgramReward>(
      `/api/v1/programs/${encodeURIComponent(program.id)}/rewards`,
      {
        method: "POST",
        body: {
          name: trimmedName,
          kind: kindInput,
          cost: parsedCost,
          discount_idr: kindInput === "discount" ? parsedDiscount : null,
        },
        idempotencyKey: addKeyRef.current,
      },
    );
    setAddPending(false);

    if (!res.ok) {
      if (res.fields?.name) {
        setNameError(res.fields.name);
      }
      if (res.fields?.cost) {
        setCostError(res.fields.cost);
      }
      if (res.fields?.discount_idr) {
        setDiscountError(res.fields.discount_idr);
      }
      if (
        !res.fields?.name &&
        !res.fields?.cost &&
        !res.fields?.discount_idr
      ) {
        setBannerError(res.message);
      }
      if (!res.retryable) {
        addKeyRef.current = "";
      }
      return;
    }

    addKeyRef.current = "";
    onUpdated([...program.rewards, res.data]);
    setNameInput("");
    setCostInput("10");
    setDiscountInput("");
    setBannerSuccess(`Hadiah "${res.data.name}" ditambahkan ke katalog.`);
  }

  async function handleSaveEdit(
    event: FormEvent<HTMLFormElement>,
    reward: ProgramReward,
  ): Promise<void> {
    event.preventDefault();
    if (editPending) {
      return;
    }

    const trimmedName = editName.trim();
    const parsedCost = parsePositiveInt(editCost);
    const parsedDiscount =
      reward.kind === "discount" ? parsePositiveInt(editDiscount) : null;

    setBannerError(null);
    setBannerSuccess(null);

    if (trimmedName.length < 2 || !parsedCost) {
      setBannerError("Periksa nama hadiah dan biaya penukaran.");
      return;
    }
    if (reward.kind === "discount" && !parsedDiscount) {
      setBannerError("Nominal potongan harga wajib positif.");
      return;
    }

    setEditPending(true);
    const res = await requestJson<ProgramReward>(
      `/api/v1/programs/${encodeURIComponent(program.id)}/rewards/${encodeURIComponent(reward.id)}`,
      {
        method: "PATCH",
        body: {
          version: reward.version,
          name: trimmedName,
          cost: parsedCost,
          ...(reward.kind === "discount"
            ? { discount_idr: parsedDiscount }
            : {}),
        },
        idempotencyKey: createIdempotencyKey(),
      },
    );
    setEditPending(false);

    if (!res.ok) {
      setBannerError(res.message);
      return;
    }

    onUpdated(
      program.rewards.map((item) =>
        item.id === reward.id ? res.data : item,
      ),
    );
    setEditingId(null);
    setBannerSuccess(`Hadiah "${res.data.name}" diperbarui.`);
  }

  async function handleToggleActive(reward: ProgramReward): Promise<void> {
    if (togglingId) {
      return;
    }

    setBannerError(null);
    setBannerSuccess(null);
    setTogglingId(reward.id);

    const res = await requestJson<ProgramReward>(
      `/api/v1/programs/${encodeURIComponent(program.id)}/rewards/${encodeURIComponent(reward.id)}`,
      {
        method: "PATCH",
        body: {
          version: reward.version,
          active: !reward.active,
        },
        idempotencyKey: createIdempotencyKey(),
      },
    );

    setTogglingId(null);

    if (!res.ok) {
      setBannerError(res.message);
      return;
    }

    onUpdated(
      program.rewards.map((item) =>
        item.id === reward.id ? res.data : item,
      ),
    );
    setBannerSuccess(
      res.data.active
        ? `Hadiah "${res.data.name}" diaktifkan kembali.`
        : `Hadiah "${res.data.name}" dinonaktifkan.`,
    );
  }

  return (
    <section
      aria-labelledby="rewards-section-heading"
      className="flex flex-col gap-5 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2
            id="rewards-section-heading"
            className="type-section-title text-[var(--text)]"
          >
            Katalog hadiah
          </h2>
          <p className="type-caption text-[var(--secondary)]">
            Minimal satu hadiah aktif diperlukan sebelum program dapat
            dipublikasikan.
          </p>
        </div>

        <span
          className={[
            "type-caption inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-semibold tabular-nums",
            badgeToneClasses(activeCount > 0 ? "success" : "warning"),
          ].join(" ")}
        >
          <GiftIcon size={15} weight="regular" aria-hidden="true" />
          <span>{activeCount} hadiah aktif</span>
        </span>
      </div>

      {showOldQrNotice ? (
        <StatusBanner
          tone="warning"
          message="Perubahan biaya atau status hadiah akan memengaruhi QR penukaran pelanggan yang belum dipindai; QR lama dengan biaya berbeda akan meminta persetujuan ulang."
        />
      ) : null}

      {bannerError ? <StatusBanner tone="error" message={bannerError} /> : null}
      {bannerSuccess ? (
        <StatusBanner tone="success" message={bannerSuccess} />
      ) : null}

      <form
        noValidate
        onSubmit={(event) => void handleAddReward(event)}
        className="grid grid-cols-1 gap-4 rounded-[16px] border border-[var(--divider)] bg-[var(--canvas)] p-4 lg:grid-cols-12"
      >
        <div className="lg:col-span-4">
          <Field
            id="reward-name"
            label="Nama hadiah"
            placeholder="Contoh: Es kopi susu"
            value={nameInput}
            error={nameError}
            onChange={(event) => {
              addKeyRef.current = "";
              setNameInput(event.target.value);
              if (nameError) {
                setNameError(undefined);
              }
            }}
          />
        </div>

        <div className="lg:col-span-3">
          <SelectField
            id="reward-kind"
            label="Jenis hadiah"
            value={kindInput}
            options={REWARD_KIND_OPTIONS}
            onChange={(event) => {
              addKeyRef.current = "";
              setKindInput(event.target.value as RewardKind);
              setDiscountError(undefined);
            }}
          />
        </div>

        <div className="lg:col-span-2">
          <Field
            id="reward-cost"
            label={`Biaya (${unitLabel})`}
            type="text"
            inputMode="numeric"
            value={costInput}
            error={costError}
            className="tabular-nums"
            onChange={(event) => {
              addKeyRef.current = "";
              setCostInput(event.target.value);
              if (costError) {
                setCostError(undefined);
              }
            }}
          />
        </div>

        {kindInput === "discount" ? (
          <div className="lg:col-span-3">
            <Field
              id="reward-discount-idr"
              label="Nominal potongan (Rp)"
              type="text"
              inputMode="numeric"
              placeholder="15000"
              value={discountInput}
              error={discountError}
              className="tabular-nums"
              onChange={(event) => {
                addKeyRef.current = "";
                setDiscountInput(event.target.value);
                if (discountError) {
                  setDiscountError(undefined);
                }
              }}
            />
          </div>
        ) : null}

        <div className="flex justify-end lg:col-span-12">
          <Action
            type="submit"
            variant="primary"
            size="compact"
            pending={addPending}
            pendingLabel="Menambahkan…"
          >
            <PlusIcon size={18} weight="regular" aria-hidden="true" />
            <span>Tambah hadiah</span>
          </Action>
        </div>
      </form>

      {sortedRewards.length === 0 ? (
        <div className="rounded-[16px] border border-dashed border-[var(--divider)] bg-[var(--canvas)] p-5">
          <p className="text-[15px] leading-[22px] font-semibold text-[var(--text)]">
            Belum ada hadiah di katalog
          </p>
          <p className="type-caption text-[var(--secondary)]">
            Tambahkan minimal satu hadiah aktif di formulir atas agar pelanggan
            memiliki target penukaran.
          </p>
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {sortedRewards.map((reward) => {
            const isEditing = editingId === reward.id;
            const isToggling = togglingId === reward.id;
            const isLastActivePublished =
              Boolean(program.published_at) &&
              reward.active &&
              activeCount <= 1;

            return (
              <li
                key={reward.id}
                className="flex flex-col gap-3 rounded-[16px] border border-[var(--divider)] bg-[var(--canvas)] p-4"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[16px] leading-[24px] font-bold text-[var(--text)]">
                        {reward.name}
                      </span>
                      <span
                        className={[
                          "type-caption inline-flex items-center rounded-full border px-2.5 py-0.5 font-semibold",
                          badgeToneClasses(
                            reward.active ? "success" : "neutral",
                          ),
                        ].join(" ")}
                      >
                        {reward.active ? "Aktif" : "Nonaktif"}
                      </span>
                    </div>
                    <p className="type-caption text-[var(--secondary)]">
                      {describeRewardKind(reward.kind)} ·{" "}
                      <span className="tabular-nums font-bold text-[var(--text)]">
                        {reward.cost} {unitLabel}
                      </span>
                      {reward.kind === "discount" && reward.discount_idr
                        ? ` · Potongan ${formatRupiah(reward.discount_idr)}`
                        : ""}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <Action
                      variant="secondary"
                      size="compact"
                      onClick={() => {
                        if (isEditing) {
                          setEditingId(null);
                        } else {
                          setEditingId(reward.id);
                          setEditName(reward.name);
                          setEditCost(String(reward.cost));
                          setEditDiscount(
                            reward.discount_idr
                              ? String(reward.discount_idr)
                              : "",
                          );
                        }
                      }}
                    >
                      <PencilSimpleIcon
                        size={18}
                        weight="regular"
                        aria-hidden="true"
                      />
                      <span>{isEditing ? "Batal" : "Ubah"}</span>
                    </Action>

                    <Action
                      variant={reward.active ? "danger" : "secondary"}
                      size="compact"
                      pending={isToggling}
                      pendingLabel="Memperbarui…"
                      disabled={isLastActivePublished}
                      disabledReason={
                        isLastActivePublished
                          ? "Program aktif wajib punya minimal 1 hadiah aktif."
                          : undefined
                      }
                      onClick={() => void handleToggleActive(reward)}
                    >
                      <span>
                        {reward.active ? "Nonaktifkan" : "Aktifkan kembali"}
                      </span>
                    </Action>
                  </div>
                </div>

                {isEditing ? (
                  <form
                    noValidate
                    onSubmit={(event) => void handleSaveEdit(event, reward)}
                    className="grid grid-cols-1 gap-3 border-t border-[var(--divider)] pt-3 sm:grid-cols-12"
                  >
                    <div className="sm:col-span-5">
                      <Field
                        id={`edit-reward-name-${reward.id}`}
                        label="Nama hadiah"
                        value={editName}
                        onChange={(event) => setEditName(event.target.value)}
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <Field
                        id={`edit-reward-cost-${reward.id}`}
                        label={`Biaya (${unitLabel})`}
                        type="text"
                        inputMode="numeric"
                        value={editCost}
                        className="tabular-nums"
                        onChange={(event) => setEditCost(event.target.value)}
                      />
                    </div>
                    {reward.kind === "discount" ? (
                      <div className="sm:col-span-4">
                        <Field
                          id={`edit-reward-discount-${reward.id}`}
                          label="Potongan (Rp)"
                          type="text"
                          inputMode="numeric"
                          value={editDiscount}
                          className="tabular-nums"
                          onChange={(event) =>
                            setEditDiscount(event.target.value)
                          }
                        />
                      </div>
                    ) : null}
                    <div className="flex justify-end sm:col-span-12">
                      <Action
                        type="submit"
                        variant="primary"
                        size="compact"
                        pending={editPending}
                        pendingLabel="Menyimpan…"
                      >
                        <span>Simpan perubahan</span>
                      </Action>
                    </div>
                  </form>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export interface CardDesignEditorSectionProps {
  merchantId: string;
  program: ProgramDetail;
  onUpdated: (updated: ProgramDetail) => void;
  defaultPreviewOpenOnMobile?: boolean;
}

export function CardDesignEditorSection({
  merchantId,
  program,
  onUpdated,
  defaultPreviewOpenOnMobile = true,
}: CardDesignEditorSectionProps): ReactElement {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [brand, setBrand] = useState<ProgramBrand>(program.brand);
  const [colorError, setColorError] = useState<string | undefined>();
  const [logoError, setLogoError] = useState<string | null>(null);
  const [logoPending, setLogoPending] = useState(false);
  const [savePending, setSavePending] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const designKeyRef = useRef<string>("");

  const contrast = evaluateCardColorContrast(brand.card_color);

  async function handleLogoChange(
    event: ChangeEvent<HTMLInputElement>,
  ): Promise<void> {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || logoPending) {
      return;
    }

    setLogoError(null);
    setBannerError(null);
    setBannerSuccess(null);

    if (!ALLOWED_LOGO_TYPES.has(file.type)) {
      setLogoError(
        "Format logo harus PNG atau WebP. Kartu sementara tetap memakai inisial kedai.",
      );
      return;
    }
    if (file.size > MAX_LOGO_BYTES) {
      setLogoError(
        "Ukuran berkas logo melebihi 2 MiB. Pilih berkas yang lebih ringkas.",
      );
      return;
    }

    const formData = new FormData();
    formData.append("file", file);

    setLogoPending(true);
    const uploadRes = await requestFormData<UploadLogoResult>(
      `/api/v1/merchants/${encodeURIComponent(merchantId)}/logo`,
      formData,
      { idempotencyKey: createIdempotencyKey() },
    );
    setLogoPending(false);

    if (!uploadRes.ok) {
      setLogoError(
        `${uploadRes.message} Kartu tetap menampilkan inisial kedai hingga unggahan berhasil.`,
      );
      return;
    }

    const nextBrand: ProgramBrand = {
      ...brand,
      logo_path: uploadRes.data.logo_path,
      logo_url: uploadRes.data.logo_url,
    };
    setBrand(nextBrand);

    // Simpan logo_path langsung ke draf program agar refresh mempertahankan logo
    const patchRes = await requestJson<ProgramDetail>(
      `/api/v1/programs/${encodeURIComponent(program.id)}`,
      {
        method: "PATCH",
        body: {
          version: program.version,
          brand: {
            logo_path: uploadRes.data.logo_path,
            card_color: nextBrand.card_color,
            foil: nextBrand.foil,
            stamp_icon: nextBrand.stamp_icon,
          },
        },
        idempotencyKey: createIdempotencyKey(),
      },
    );

    if (patchRes.ok) {
      onUpdated(patchRes.data);
      setBannerSuccess("Logo kedai berhasil diunggah dan disimpan ke draf.");
    } else {
      setBannerSuccess("Logo diunggah. Klik Simpan tampilan kartu untuk menyimpan.");
    }
  }

  async function handleSaveDesign(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (savePending) {
      return;
    }

    setColorError(undefined);
    setBannerError(null);
    setBannerSuccess(null);

    if (!contrast.validHex) {
      setColorError("Masukkan kode warna hex 6 digit, misalnya #263A2E.");
      return;
    }
    if (!contrast.readable) {
      setColorError(
        `Kontras teks pada warna ini ${contrast.contrastRatio}:1 (minimal 4,5:1). Pilih warna lebih gelap atau lebih terang.`,
      );
      return;
    }

    if (!designKeyRef.current) {
      designKeyRef.current = createIdempotencyKey();
    }

    setSavePending(true);
    const res = await requestJson<ProgramDetail>(
      `/api/v1/programs/${encodeURIComponent(program.id)}`,
      {
        method: "PATCH",
        body: {
          version: program.version,
          brand: {
            logo_path: brand.logo_path,
            card_color: brand.card_color.toUpperCase(),
            foil: brand.foil,
            stamp_icon: brand.stamp_icon,
          },
        },
        idempotencyKey: designKeyRef.current,
      },
    );
    setSavePending(false);

    if (!res.ok) {
      if (res.fields?.["brand.card_color"]) {
        setColorError(res.fields["brand.card_color"]);
      } else {
        setBannerError(res.message);
      }
      if (!res.retryable) {
        designKeyRef.current = "";
      }
      return;
    }

    designKeyRef.current = "";
    setBrand(res.data.brand);
    setBannerSuccess("Tampilan kartu loyalty berhasil disimpan.");
    onUpdated(res.data);
  }

  return (
    <section
      aria-labelledby="card-design-heading"
      className="flex flex-col gap-6 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2
            id="card-design-heading"
            className="type-section-title text-[var(--text)]"
          >
            Desain kartu merek
          </h2>
          <p className="type-caption text-[var(--secondary)]">
            Atur logo, warna utama kartu, motif foil, dan ikon stempel.
          </p>
        </div>
        <span
          className={[
            "type-caption inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-semibold",
            badgeToneClasses(contrast.readable ? "success" : "danger"),
          ].join(" ")}
        >
          <PaintBrushIcon size={15} weight="regular" aria-hidden="true" />
          <span>
            {contrast.validHex
              ? `Kontras ${contrast.contrastRatio}:1`
              : "Hex tidak valid"}
          </span>
        </span>
      </div>

      {bannerError ? <StatusBanner tone="error" message={bannerError} /> : null}
      {bannerSuccess ? (
        <StatusBanner tone="success" message={bannerSuccess} />
      ) : null}

      <div className="flex flex-col gap-3 rounded-[16px] border border-[var(--divider)] bg-[var(--canvas)] p-4">
        <div className="flex flex-col gap-1">
          <span className="text-[16px] leading-[24px] font-semibold text-[var(--text)]">
            Logo kedai (opsional)
          </span>
          <p className="type-caption text-[var(--secondary)]">
            Format PNG atau WebP maksimal 2 MiB. Jika belum ada, kartu
            otomatis menampilkan inisial nama kedai.
          </p>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/webp"
          aria-label="Pilih berkas logo PNG atau WebP"
          onChange={(event) => void handleLogoChange(event)}
          className="sr-only"
        />

        <div className="flex flex-wrap items-center gap-3">
          <Action
            variant="secondary"
            size="compact"
            pending={logoPending}
            pendingLabel="Mengunggah…"
            onClick={() => fileInputRef.current?.click()}
          >
            <UploadSimpleIcon size={18} weight="regular" aria-hidden="true" />
            <span>
              {logoError
                ? "Unggah ulang logo"
                : brand.logo_path
                  ? "Ganti logo"
                  : "Unggah logo"}
            </span>
          </Action>

          {brand.logo_path ? (
            <Action
              variant="ghost"
              size="compact"
              onClick={() => {
                designKeyRef.current = "";
                setBrand((prev) => ({
                  ...prev,
                  logo_path: null,
                  logo_url: null,
                }));
              }}
            >
              <span>Gunakan inisial saja</span>
            </Action>
          ) : null}
        </div>

        {logoError ? (
          <p role="alert" className="type-caption text-[var(--danger)]">
            {logoError}
          </p>
        ) : null}
      </div>

      <form
        noValidate
        onSubmit={(event) => void handleSaveDesign(event)}
        className="flex flex-col gap-5"
      >
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-12">
            <div className="sm:col-span-6">
              <Field
                id="brand-card-color"
                label="Warna kartu (hex)"
                placeholder="#263A2E"
                value={brand.card_color}
                error={colorError}
                hint="Minimal kontras 4,5:1 terhadap teks putih atau arang."
                className="font-mono uppercase"
                onChange={(event) => {
                  designKeyRef.current = "";
                  setBrand((prev) => ({
                    ...prev,
                    card_color: event.target.value,
                  }));
                  if (colorError) {
                    setColorError(undefined);
                  }
                }}
              />
            </div>

            <div className="flex flex-col gap-2 sm:col-span-6">
              <label
                htmlFor="brand-color-picker"
                className="text-[16px] leading-[24px] font-semibold text-[var(--text)]"
              >
                Pemilih warna cepat
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  id="brand-color-picker"
                  type="color"
                  value={contrast.validHex ? brand.card_color : "#263A2E"}
                  onChange={(event) => {
                    designKeyRef.current = "";
                    setBrand((prev) => ({
                      ...prev,
                      card_color: event.target.value.toUpperCase(),
                    }));
                    setColorError(undefined);
                  }}
                  className="h-12 w-14 cursor-pointer rounded-[10px] border border-[var(--secondary)] bg-[var(--surface)] p-1"
                />
                {BRAND_COLOR_PRESETS.map((preset) => (
                  <button
                    key={preset.hex}
                    type="button"
                    aria-label={`Pilih warna ${preset.label} (${preset.hex})`}
                    onClick={() => {
                      designKeyRef.current = "";
                      setBrand((prev) => ({ ...prev, card_color: preset.hex }));
                      setColorError(undefined);
                    }}
                    style={{ backgroundColor: preset.hex }}
                    className="h-11 w-11 cursor-pointer rounded-[10px] border border-[var(--primary-border)]"
                  />
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <SelectField
            id="brand-foil"
            label="Motif foil"
            value={brand.foil}
            options={FOIL_OPTIONS.map((f) => ({
              value: f.value,
              label: f.label,
            }))}
            onChange={(event) => {
              designKeyRef.current = "";
              setBrand((prev) => ({
                ...prev,
                foil: event.target.value as BrandFoil,
              }));
            }}
          />

          <SelectField
            id="brand-stamp-icon"
            label="Ikon stempel"
            value={brand.stamp_icon}
            options={STAMP_ICON_OPTIONS.map((icon) => ({
              value: icon.value,
              label: icon.label,
            }))}
            onChange={(event) => {
              designKeyRef.current = "";
              setBrand((prev) => ({
                ...prev,
                stamp_icon: event.target.value as StampIcon,
              }));
            }}
          />
        </div>

        <DualCardPreview
          merchantName={program.merchant_name}
          mode={program.mode}
          brand={brand}
          rewards={program.rewards}
          collapsibleOnMobile
          defaultOpenOnMobile={defaultPreviewOpenOnMobile}
        />

        <div className="flex justify-end">
          <Action
            type="submit"
            variant="primary"
            pending={savePending}
            pendingLabel="Menyimpan…"
          >
            <span>Simpan tampilan kartu</span>
          </Action>
        </div>
      </form>
    </section>
  );
}
