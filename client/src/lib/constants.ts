export const FOCUS_AREAS = [
  "Education",
  "Health",
  "Environment",
  "Arts & Culture",
  "Housing",
  "Youth Development",
  "Senior Services",
  "Animal Welfare",
  "Food Security",
  "STEM",
  "Workforce Development",
  "Mental Health",
  "Community Development",
  "Social Justice",
  "Technology",
  "Operating Support",
] as const;

export const FUNDER_TYPES = [
  "Corporate",
  "Foundation",
  "Government",
  "Community",
  "Private/Corporate",
] as const;

export const GRANT_STATUSES = [
  "discovered",
  "reviewing",
  "applying",
  "submitted",
  "awarded",
  "rejected",
  "dismissed",
] as const;

export const APPLICATION_STATUSES = [
  "drafting",
  "ready",
  "submitted",
  "awarded",
  "rejected",
] as const;

export const MATCH_CATEGORIES = {
  perfect: { label: "Perfect Match", color: "bg-emerald-600 dark:bg-emerald-500", textColor: "text-emerald-700 dark:text-emerald-400", min: 90 },
  strong: { label: "Strong Match", color: "bg-blue-600 dark:bg-blue-500", textColor: "text-blue-700 dark:text-blue-400", min: 75 },
  worth: { label: "Worth Considering", color: "bg-amber-500 dark:bg-amber-400", textColor: "text-amber-700 dark:text-amber-400", min: 60 },
  longshot: { label: "Long Shot", color: "bg-orange-500 dark:bg-orange-400", textColor: "text-orange-700 dark:text-orange-400", min: 50 },
  low: { label: "Low Match", color: "bg-muted", textColor: "text-muted-foreground", min: 0 },
} as const;

export function getMatchCategory(score: number | null | undefined) {
  if (!score) return MATCH_CATEGORIES.low;
  if (score >= 90) return MATCH_CATEGORIES.perfect;
  if (score >= 75) return MATCH_CATEGORIES.strong;
  if (score >= 60) return MATCH_CATEGORIES.worth;
  if (score >= 50) return MATCH_CATEGORIES.longshot;
  return MATCH_CATEGORIES.low;
}

export function getDeadlineUrgency(deadline: string | Date | null | undefined) {
  if (!deadline) return null;
  const d = new Date(deadline);
  const now = new Date();
  const daysLeft = Math.ceil((d.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
  if (daysLeft < 0) return { label: "Expired", color: "text-muted-foreground", days: daysLeft };
  if (daysLeft <= 7) return { label: `${daysLeft}d left`, color: "text-red-600 dark:text-red-400", days: daysLeft };
  if (daysLeft <= 30) return { label: `${daysLeft}d left`, color: "text-amber-600 dark:text-amber-400", days: daysLeft };
  return { label: `${daysLeft}d left`, color: "text-muted-foreground", days: daysLeft };
}

export function formatCurrency(amount: number | null | undefined) {
  if (!amount) return "N/A";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(amount);
}

export function formatAmountRange(min: number | null | undefined, max: number | null | undefined) {
  if (!min && !max) return "Amount TBD";
  if (min && max) return `${formatCurrency(min)} - ${formatCurrency(max)}`;
  if (min) return `From ${formatCurrency(min)}`;
  return `Up to ${formatCurrency(max)}`;
}
