/**
 * Used goods (0030_used_goods.sql). The condition report staff fill in for every used item, and the
 * checklist that must pass before it can be published. The database applies the same rules
 * (public.used_report_problems), so a used item can never go live with missing details.
 */

export const USED_GRADES = ["like_new", "very_good", "good", "fair"] as const;
export type UsedGrade = (typeof USED_GRADES)[number];

export type UsedReport = {
  /** Months since it was first bought/used. */
  age_months: number | null;
  /** How it was used: by whom, how often, where it was kept (at least 40 characters). */
  usage: string;
  has_defects: boolean | null;
  /** Every scratch, dent, stain, missing part or fault, and which photo shows it (20+ characters when there are defects). */
  defects: string;
  /** Staff tested every function in person. */
  tested: boolean;
  /** What was tested and how (30+ characters). */
  test_notes: string;
  all_functions_work: boolean | null;
  /** What comes with it, e.g. "Phone, original charger, box". */
  included: string;
  original_box: boolean;
  has_battery: boolean | null;
  battery_health: number | null;
  /** Herufi's own warranty in days (0 = sold as is). */
  warranty_days: number | null;
  /** The inspector confirms they examined the item in person and the report is accurate. */
  inspected: boolean;
  /** Set by the database when the report is confirmed. */
  inspected_at?: string | null;
};

export const EMPTY_REPORT: UsedReport = {
  age_months: null, usage: "", has_defects: null, defects: "", tested: false, test_notes: "", all_functions_work: null,
  included: "", original_box: false, has_battery: null, battery_health: null, warranty_days: null, inspected: false,
};

export const USED_MIN = { usage: 40, defects: 20, testNotes: 30, description: 150, photos: 4 } as const;

export function toReport(raw: unknown): UsedReport {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<UsedReport>;
  return { ...EMPTY_REPORT, ...r };
}

/** Everything still missing before a used item may be published. Empty = ready. Messages are for staff. */
export function usedProblems(grade: UsedGrade | "" | null, r: UsedReport, ctx: { description: string; photos: number; variants: number; wholesale: boolean; groupDeal: boolean }) {
  const p: { key: string; message: string }[] = [];
  const len = (s: string | null | undefined) => (s ?? "").trim().length;
  if (!grade || !USED_GRADES.includes(grade)) p.push({ key: "condition", message: "Choose the condition grade" });
  if (r.age_months == null || !Number.isInteger(r.age_months) || r.age_months < 0 || r.age_months > 600) p.push({ key: "age", message: "Enter its age in months" });
  if (len(r.usage) < USED_MIN.usage) p.push({ key: "usage", message: `Describe how it was used (at least ${USED_MIN.usage} characters)` });
  if (r.has_defects == null) p.push({ key: "defects", message: "Say whether it has any defects" });
  else if (r.has_defects && len(r.defects) < USED_MIN.defects) p.push({ key: "defects", message: `Describe every defect and which photo shows it (at least ${USED_MIN.defects} characters)` });
  if (!r.tested || len(r.test_notes) < USED_MIN.testNotes) p.push({ key: "test", message: `Test it in person and write what you tested (at least ${USED_MIN.testNotes} characters)` });
  if (r.all_functions_work == null) p.push({ key: "functions", message: "Say whether every function works" });
  else if (!r.all_functions_work && !r.has_defects) p.push({ key: "functions", message: "A function doesn't work: list it under defects" });
  if (len(r.included) < 3) p.push({ key: "included", message: "List what's included" });
  if (r.has_battery == null) p.push({ key: "battery", message: "Say whether it has a battery" });
  else if (r.has_battery && (r.battery_health == null || r.battery_health < 1 || r.battery_health > 100)) p.push({ key: "battery", message: "Enter the battery health (1–100%)" });
  if (r.warranty_days == null || r.warranty_days < 0 || r.warranty_days > 365) p.push({ key: "warranty", message: "Enter the warranty in days (0 if sold as is)" });
  if (len(ctx.description) < USED_MIN.description) p.push({ key: "description", message: `Write a fuller description (at least ${USED_MIN.description} characters)` });
  if (ctx.photos < USED_MIN.photos) p.push({ key: "photos", message: `Add at least ${USED_MIN.photos} photos, including any defects` });
  if (ctx.variants > 0) p.push({ key: "variants", message: "A used item is one specific item: remove colours/sizes" });
  if (ctx.wholesale) p.push({ key: "wholesale", message: "Used items can't be wholesale products" });
  if (ctx.groupDeal) p.push({ key: "group", message: "Used items can't have a group deal" });
  if (!r.inspected) p.push({ key: "inspected", message: "Confirm you inspected the item in person and the report is accurate" });
  return p;
}
