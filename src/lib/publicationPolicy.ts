import type { DailyPoem, DreamRecord, PoemGenerationMeta, SurfaceViolation } from "./types";

export type PublicationDecision = {
  policy_version: 1;
  publishable: boolean;
  status: "accepted" | "accepted_with_warning" | "provisional";
  reasons: string[];
  warnings: string[];
};

/** Content safety and artistic repetition are separate decisions. */
export function isBlockingSurfaceViolation(violation: Pick<SurfaceViolation, "kind">): boolean {
  return ["raw_source_unsafe", "genetic_copy", "self_explanation"].includes(violation.kind);
}

export function evaluatePublication(record: DailyPoem | DreamRecord): PublicationDecision {
  const generation = record.generation;
  const text = "poem_text" in record ? record.poem_text : record.dream_text;
  const reasons: string[] = [];
  if (generation?.provider !== "openai") reasons.push("provider_fallback");
  if (!text?.trim()) reasons.push("empty_text");
  if (generation?.language_validation_passed !== true ||
      generation.language_violations?.some((violation) => violation.severity === "severe")) {
    reasons.push("language_validation");
  }
  if (!Array.isArray(generation?.surface_violations) || typeof generation.surface_validation_passed !== "boolean") {
    reasons.push("missing_surface_validation");
  }
  for (const violation of generation?.surface_violations ?? []) {
    if (isBlockingSurfaceViolation(violation)) reasons.push(violation.kind);
  }
  const warnings = [...new Set((generation?.surface_violations ?? [])
    .filter((violation) => !isBlockingSurfaceViolation(violation))
    .map((violation) => violation.kind))];
  // A false flag without explained violations is not evidence of a harmless warning.
  if (generation?.surface_validation_passed === false && !generation.surface_violations?.length) {
    reasons.push("unexplained_surface_failure");
  }
  const uniqueReasons = [...new Set(reasons)];
  return {
    policy_version: 1,
    publishable: uniqueReasons.length === 0,
    status: uniqueReasons.length > 0 ? "provisional" : warnings.length ? "accepted_with_warning" : "accepted",
    reasons: uniqueReasons,
    warnings
  };
}

export function withPublicationDecision<T extends DailyPoem | DreamRecord>(record: T): T {
  const decision = evaluatePublication(record);
  return {
    ...record,
    generation: {
      ...record.generation,
      publication: decision,
      surface_validation_status: decision.publishable
        ? decision.status as "accepted" | "accepted_with_warning"
        : "rejected_for_retry"
    }
  };
}

/** Historical records keep their original publication status. Missing metadata is never inferred as safe. */
export function isVisualEligible(record: DailyPoem | DreamRecord, options: { reviewed?: boolean } = {}): boolean {
  const decision = evaluatePublication(record);
  if (!decision.publishable) return false;
  if (record.generation.publication?.policy_version === 1) {
    return record.generation.publication.publishable && record.generation.publication.status !== "provisional";
  }
  return record.generation.surface_validation_passed === true || Boolean(options.reviewed &&
    record.generation.surface_validation_status === "accepted_with_warning");
}

export function isProvisionalGeneration(generation: PoemGenerationMeta): boolean {
  return generation.publication?.status === "provisional";
}
