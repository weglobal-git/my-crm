import type {
  PendingMaterialItem,
  ProgressStepConfig,
  ProgressStepData,
} from "./flow-types";

export function formatLogDate(dateStr?: string | null): string {
  if (!dateStr) return "-";
  const trimmed = dateStr.trim();
  const d = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? new Date(`${trimmed}T00:00:00+07:00`)
    : new Date(trimmed);
  if (Number.isNaN(d.getTime())) return trimmed;
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Bangkok",
  }).format(d);
}

export function parseJsonObject<T>(val: unknown, fallback: T): T {
  if (val && typeof val === "object" && !Array.isArray(val)) {
    return val as T;
  }
  return fallback;
}

export function parseStepConfig(val: unknown): ProgressStepConfig {
  const raw = parseJsonObject<Partial<ProgressStepConfig>>(val, {});
  return {
    kind: raw.kind || "SIMPLE_CHECK",
    syncField: raw.syncField ?? null,
    equipmentOptions: Array.isArray(raw.equipmentOptions)
      ? raw.equipmentOptions
      : undefined,
    ingredientOptions: Array.isArray(raw.ingredientOptions)
      ? raw.ingredientOptions
      : undefined,
    factoryDepartmentId: raw.factoryDepartmentId ?? null,
    warehouseDepartmentId: raw.warehouseDepartmentId ?? null,
    factoryDeptName: raw.factoryDeptName,
    warehouseDeptName: raw.warehouseDeptName,
    customFields: Array.isArray(raw.customFields)
      ? raw.customFields
      : undefined,
  };
}

export function parseStepData(val: unknown): ProgressStepData {
  const raw = parseJsonObject<Partial<ProgressStepData>>(val, {});
  return {
    note: typeof raw.note === "string" ? raw.note : undefined,
    reserveId: raw.reserveId !== undefined ? raw.reserveId : undefined,
    invoiceId: raw.invoiceId !== undefined ? raw.invoiceId : undefined,
    codeName:
      typeof raw.codeName === "string"
        ? raw.codeName
        : raw.codeName === null
        ? null
        : undefined,
    desiredLoadingMonth:
      typeof raw.desiredLoadingMonth === "string"
        ? raw.desiredLoadingMonth
        : raw.desiredLoadingMonth === null
        ? null
        : undefined,
    confirmedLoadingDate:
      typeof raw.confirmedLoadingDate === "string"
        ? raw.confirmedLoadingDate
        : raw.confirmedLoadingDate === null
        ? null
        : undefined,
    customValues:
      raw.customValues && typeof raw.customValues === "object"
        ? raw.customValues
        : undefined,
    factoryDecision: raw.factoryDecision ?? null,
    estimatedReadyDate: raw.estimatedReadyDate ?? null,
    pendingReason:
      typeof raw.pendingReason === "string" ? raw.pendingReason : null,
    pendingItems: Array.isArray(raw.pendingItems)
      ? raw.pendingItems
      : undefined,
    confirmedReadyDate: raw.confirmedReadyDate ?? null,
    firstConfirmedAt:
      typeof raw.firstConfirmedAt === "string" ? raw.firstConfirmedAt : null,
    revisions: Array.isArray(raw.revisions) ? raw.revisions : undefined,
    postponeRounds: Array.isArray(raw.postponeRounds)
      ? raw.postponeRounds
      : undefined,
  };
}

export function sanitizePendingItems(
  items?: PendingMaterialItem[]
): PendingMaterialItem[] {
  return (items || [])
    .map((item, idx) => ({
      id: item.id || `item-${Date.now()}-${idx}`,
      category:
        item.category === "INGREDIENT"
          ? ("INGREDIENT" as const)
          : ("EQUIPMENT" as const),
      itemName: (item.itemName || "").trim(),
      detail: item.detail?.trim() || "",
      etaDate: item.etaDate?.trim() || null,
      received: Boolean(item.received),
    }))
    .filter((item) => item.itemName.length > 0);
}
