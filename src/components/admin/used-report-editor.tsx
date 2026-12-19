"use client";

import { CheckCircle2, CircleAlert } from "lucide-react";
import { Checkbox, Field, Input, Select, Textarea } from "@/components/ui/input";
import { USED_GRADES, USED_MIN, type UsedGrade, type UsedReport } from "@/lib/used";
import { cn } from "@/lib/utils";

export const GRADE_LABEL: Record<UsedGrade, string> = {
  like_new: "Like new: no visible marks, works perfectly",
  very_good: "Very good: light signs of use, works perfectly",
  good: "Good: visible wear (listed below), works perfectly",
  fair: "Fair: heavy wear or a listed fault",
};

/** Yes / No / not answered, so "not answered" can never be mistaken for "No". */
function YesNo({ label, value, onChange }: { label: string; value: boolean | null; onChange: (v: boolean) => void }) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium">{label}</legend>
      <div className="flex gap-2">
        {([true, false] as const).map((v) => (
          <button key={String(v)} type="button" onClick={() => onChange(v)} aria-pressed={value === v}
            className={cn("h-10 rounded-full border px-4 text-sm", value === v ? "border-foreground bg-foreground text-background" : "border-border-strong hover:border-foreground")}>
            {v ? "Yes" : "No"}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

const num = (s: string) => (s.trim() === "" ? null : Math.round(Number(s.replace(/[^\d.]/g, ""))));
const Count = ({ text, min }: { text: string; min: number }) => (
  <span className={cn("tabular-nums", text.trim().length >= min ? "text-success" : "text-muted")}>{text.trim().length}/{min}</span>
);

/** The condition report for a used item, with the publish checklist. */
export function UsedReportEditor({ grade, report, onGrade, onChange, problems }: {
  grade: UsedGrade | ""; report: UsedReport; onGrade: (g: UsedGrade | "") => void; onChange: (r: UsedReport) => void;
  problems: { key: string; message: string }[];
}) {
  const set = <K extends keyof UsedReport>(k: K, v: UsedReport[K]) => onChange({ ...report, [k]: v, ...(k !== "inspected" ? { inspected: false } : {}) });
  return (
    <div className="space-y-5">
      <p className="text-sm text-muted">
        Buyers can&apos;t see or touch a used item, so describe it fully and honestly. It can only be published when every point below is complete.
        Changing any answer clears the inspection confirmation, so the final check always covers the latest report.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Condition grade" htmlFor="used_grade">
          <Select id="used_grade" value={grade} onChange={(e) => { onGrade(e.target.value as UsedGrade | ""); onChange({ ...report, inspected: false }); }}>
            <option value="">Choose…</option>
            {USED_GRADES.map((g) => <option key={g} value={g}>{GRADE_LABEL[g]}</option>)}
          </Select>
        </Field>
        <Field label="Age (months since first used)" htmlFor="used_age"><Input id="used_age" inputMode="numeric" value={report.age_months ?? ""} onChange={(e) => set("age_months", num(e.target.value))} /></Field>
      </div>
      <Field label="How it was used" htmlFor="used_usage" hint={<>Who used it, how often, how it was kept, why it&apos;s sold. <Count text={report.usage} min={USED_MIN.usage} /></>}>
        <Textarea id="used_usage" rows={3} value={report.usage} onChange={(e) => set("usage", e.target.value)} placeholder="e.g. Used by one owner for office work about 4 hours a day, kept in a case, traded in for a newer model." />
      </Field>

      <YesNo label="Does it have any defects (scratches, dents, stains, faults, missing parts)?" value={report.has_defects} onChange={(v) => set("has_defects", v)} />
      {report.has_defects && (
        <Field label="Every defect, and which photo shows it" htmlFor="used_defects" hint={<Count text={report.defects} min={USED_MIN.defects} />}>
          <Textarea id="used_defects" rows={3} value={report.defects} onChange={(e) => set("defects", e.target.value)} placeholder="e.g. 2 cm scratch on the back cover (photo 3); small dent on the bottom-left corner (photo 4)." />
        </Field>
      )}

      <div className="rounded-xl bg-surface-2 p-4">
        <Checkbox checked={report.tested} onChange={(e) => set("tested", e.target.checked)} label="I tested every function in person" />
        <Field className="mt-3" label="What you tested and the results" htmlFor="used_test" hint={<Count text={report.test_notes} min={USED_MIN.testNotes} />}>
          <Textarea id="used_test" rows={3} value={report.test_notes} onChange={(e) => set("test_notes", e.target.value)} placeholder="e.g. Screen, touch, all buttons, both cameras, Wi-Fi, Bluetooth, charging port and speakers tested on 18 Dec: all fine." />
        </Field>
        <div className="mt-3"><YesNo label="Does every function work?" value={report.all_functions_work} onChange={(v) => set("all_functions_work", v)} /></div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="What's included" htmlFor="used_included"><Input id="used_included" value={report.included} onChange={(e) => set("included", e.target.value)} placeholder="e.g. Laptop, original charger" /></Field>
        <Field label="Herufi warranty (days, 0 = sold as is)" htmlFor="used_warranty"><Input id="used_warranty" inputMode="numeric" value={report.warranty_days ?? ""} onChange={(e) => set("warranty_days", num(e.target.value))} /></Field>
      </div>
      <Checkbox checked={report.original_box} onChange={(e) => set("original_box", e.target.checked)} label="Comes in its original box" />
      <div className="grid gap-4 sm:grid-cols-2">
        <YesNo label="Does it have a battery?" value={report.has_battery} onChange={(v) => set("has_battery", v)} />
        {report.has_battery && <Field label="Battery health (%)" htmlFor="used_battery"><Input id="used_battery" inputMode="numeric" value={report.battery_health ?? ""} onChange={(e) => set("battery_health", num(e.target.value))} /></Field>}
      </div>

      <div className={cn("rounded-xl border p-4", problems.length ? "border-sale/40 bg-sale-soft" : "border-success/40 bg-success/10")}>
        <p className="flex items-center gap-2 text-sm font-semibold">
          {problems.length ? <><CircleAlert className="h-4 w-4 text-sale" /> Before it can be published</> : <><CheckCircle2 className="h-4 w-4 text-success" /> Ready to publish</>}
        </p>
        {problems.length > 0 && <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{problems.map((p) => <li key={p.key}>{p.message}</li>)}</ul>}
        <Checkbox className="mt-3" checked={report.inspected} onChange={(e) => set("inspected", e.target.checked)}
          label="I inspected this item in person, checked every detail above against it, and the photos show its real condition" />
      </div>
    </div>
  );
}
