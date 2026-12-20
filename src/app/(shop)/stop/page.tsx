import type { Metadata } from "next";
import { CheckCircle2 } from "lucide-react";
import { StopForm } from "@/components/marketing/stop-form";
import { getI18n } from "@/i18n/server";
import { validUnsubscribeToken } from "@/lib/order-link";
import { stopMarketing } from "@/lib/marketing";

export const metadata: Metadata = { title: "Stop promotions", robots: { index: false } };
export const dynamic = "force-dynamic";

/** Stop promotional SMS and emails: one click from an email's link, or enter a phone number / email (from SMS). */
export default async function StopPage({ searchParams }: PageProps<"/stop">) {
  const sp = await searchParams;
  const { locale } = await getI18n();
  const sw = locale === "sw";
  const email = typeof sp.e === "string" ? sp.e : null;
  const token = typeof sp.t === "string" ? sp.t : null;
  const oneClick = email && validUnsubscribeToken(email, token);
  if (oneClick) await stopMarketing({ email });

  return (
    <div className="container-page max-w-lg py-16">
      <h1 className="text-3xl font-semibold tracking-tight">{sw ? "Acha ujumbe wa matangazo" : "Stop promotions"}</h1>
      {oneClick ? (
        <p className="mt-6 flex gap-2 rounded-2xl bg-success/10 p-4 text-success"><CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />
          {sw ? `Hutapokea tena barua pepe za matangazo kwenye ${email}. Taarifa za oda zako zitaendelea kufika.` : `${email} won't get promotional emails any more. You'll still get updates about your orders.`}</p>
      ) : (
        <>
          <p className="mt-3 text-muted">{sw ? "Weka namba yako ya simu au barua pepe. Taarifa za oda zako zitaendelea kufika." : "Enter your phone number or email. You'll still get updates about your orders."}</p>
          <StopForm sw={sw} />
        </>
      )}
    </div>
  );
}
