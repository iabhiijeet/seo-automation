import type { AppSettings, SettingsPatch } from "@/lib/api";

export interface SettingsField {
  key: keyof SettingsPatch;
  label: string;
  hint: string;
  min: number;
  max: number;
  integer: boolean;
}

/** Guard settings exposed by GET/PATCH /api/settings — never credentials. */
export const SETTINGS_FIELDS: SettingsField[] = [
  { key: "fetchMaxItemsPerBatch", label: "Max items per FETCH batch", hint: "Default cap for a fetch batch.", min: 1, max: 5000, integer: true },
  { key: "generateMaxItemsPerBatch", label: "Max items per GENERATE batch", hint: "Default cap for a generation batch.", min: 1, max: 5000, integer: true },
  { key: "publishMaxItemsPerBatch", label: "Max items per PUBLISH batch", hint: "Default cap for a publish batch.", min: 1, max: 500, integer: true },
  { key: "generateCostCapUsd", label: "Generate cost cap (USD)", hint: "Batches stop before exceeding this spend.", min: 0, max: 100000, integer: false },
  { key: "circuitBreakerConsecutive", label: "Consecutive failures to trip", hint: "Stop a batch after this many failures in a row.", min: 1, max: 100, integer: true },
  { key: "circuitBreakerRatePct", label: "Failure rate % to trip", hint: "Stop a batch above this rate after enough samples.", min: 1, max: 100, integer: true },
  { key: "circuitBreakerMinSamples", label: "Minimum samples for rate check", hint: "Only apply the rate check after this many items.", min: 1, max: 10000, integer: true },
];

export function settingsToForm(settings: AppSettings): Record<keyof SettingsPatch, string> {
  return {
    fetchMaxItemsPerBatch: String(settings.fetchMaxItemsPerBatch),
    generateMaxItemsPerBatch: String(settings.generateMaxItemsPerBatch),
    publishMaxItemsPerBatch: String(settings.publishMaxItemsPerBatch),
    generateCostCapUsd: String(settings.generateCostCapUsd),
    circuitBreakerConsecutive: String(settings.circuitBreakerConsecutive),
    circuitBreakerRatePct: String(settings.circuitBreakerRatePct),
    circuitBreakerMinSamples: String(settings.circuitBreakerMinSamples),
  };
}

export type ValidationResult =
  | { ok: true; patch: SettingsPatch }
  | { ok: false; errors: Partial<Record<keyof SettingsPatch, string>> };

/** Client-side mirror of the API zod rules. Empty values are rejected. */
export function validateSettingsForm(values: Record<keyof SettingsPatch, string>): ValidationResult {
  const errors: Partial<Record<keyof SettingsPatch, string>> = {};
  const patch: Record<string, number> = {};

  for (const field of SETTINGS_FIELDS) {
    const raw = values[field.key]?.trim() ?? "";
    const n = Number(raw);
    if (!raw || !Number.isFinite(n)) {
      errors[field.key] = "Enter a number.";
      continue;
    }
    if (field.integer && !Number.isInteger(n)) {
      errors[field.key] = "Must be a whole number.";
      continue;
    }
    if (n < field.min || n > field.max) {
      errors[field.key] = `Must be between ${field.min} and ${field.max}.`;
      continue;
    }
    patch[field.key] = n;
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, patch: patch as SettingsPatch };
}

export function isAdmin(me: { role: string } | undefined): boolean {
  return me?.role === "admin";
}
