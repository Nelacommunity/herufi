"use client";

import { useActionState } from "react";
import { stopPromotions } from "@/actions/marketing";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function StopForm({ sw }: { sw: boolean }) {
  const [state, action, pending] = useActionState(stopPromotions, null);
  return (
    <form action={action} className="mt-6 space-y-3">
      <Input name="contact" required maxLength={254} placeholder={sw ? "0754 123 456 au jina@mfano.com" : "0754 123 456 or name@example.com"} aria-label={sw ? "Simu au barua pepe" : "Phone or email"} />
      <Button type="submit" loading={pending}>{sw ? "Acha matangazo" : "Stop promotions"}</Button>
      {state && <p className={state.ok ? "text-success" : "text-sale"}>{state.ok ? (sw ? "Imefanyika. Hutapokea tena matangazo." : "Done. You won't get promotions any more.") : state.error}</p>}
    </form>
  );
}
