import { BadgeCheck, CheckCircle2, CircleAlert } from "lucide-react";
import { getI18n } from "@/i18n/server";
import { fmt } from "@/i18n/config";
import { toReport, type UsedGrade } from "@/lib/used";
import { cn, formatDate } from "@/lib/utils";

/** The full condition report of a used item, shown near the top of its product page. */
export async function ConditionReport({ grade, report: raw, className }: { grade: UsedGrade | null | undefined; report: unknown; className?: string }) {
  const { t, locale } = await getI18n();
  const u = t.used;
  const r = toReport(raw);
  const age = r.age_months == null ? null : r.age_months < 1 ? u.ageUnderMonth : fmt(u.ageMonths, { n: r.age_months });
  const rows: [string, React.ReactNode][] = [
    ...(age ? [[u.age, age] as [string, React.ReactNode]] : []),
    [u.usage, r.usage],
    [u.defects, r.has_defects ? <span key="d" className="whitespace-pre-line">{r.defects}</span> : u.noDefects],
    [u.tested, <span key="t"><span className="whitespace-pre-line">{r.test_notes}</span><span className={cn("mt-1 flex items-center gap-1.5 font-medium", r.all_functions_work ? "text-success" : "text-sale")}>{r.all_functions_work ? <CheckCircle2 className="h-4 w-4" /> : <CircleAlert className="h-4 w-4" />}{r.all_functions_work ? u.functions : u.notAllFunctions}</span></span>],
    [u.included, <span key="i">{r.included}{r.original_box && <span className="block text-muted">{u.originalBox}</span>}</span>],
    ...(r.has_battery && r.battery_health != null ? [[u.battery, `${r.battery_health}%`] as [string, React.ReactNode]] : []),
    [u.warranty, r.warranty_days ? fmt(u.warrantyDays, { n: r.warranty_days }) : u.soldAsIs],
  ];
  return (
    <section className={cn("rounded-2xl border border-border p-5 sm:p-6", className)} aria-labelledby="condition-report">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 id="condition-report" className="text-lg font-semibold">{u.report}</h2>
        {grade && <span className="rounded-full bg-foreground px-3 py-1 text-sm font-semibold text-background">{u.grades[grade]}</span>}
      </div>
      {grade && <p className="mt-1 text-sm text-muted">{u.gradeHelp[grade]}</p>}
      <dl className="mt-4 divide-y divide-border text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="grid gap-1 py-3 sm:grid-cols-[34%_1fr] sm:gap-4"><dt className="font-medium">{k}</dt><dd className="text-muted">{v}</dd></div>
        ))}
      </dl>
      {r.inspected_at && <p className="mt-3 flex items-center gap-2 text-sm font-medium text-success"><BadgeCheck className="h-4 w-4" /> {fmt(u.inspected, { date: formatDate(r.inspected_at, "long", locale) })}</p>}
      <p className="mt-2 text-xs text-muted">{u.oneOnly}</p>
    </section>
  );
}
