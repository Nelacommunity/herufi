"use client";

import { useEffect } from "react";
import { createClient } from "@/lib/supabase/client";

/**
 * Approval sets a `wholesale` flag in the shopper's session token (see reviewWholesale), which the site uses to
 * keep wholesalers out of the retail shop. Tokens only pick that up when they refresh, so refresh once here
 * if the database says approved but the token doesn't know yet.
 */
export function WholesaleSessionSync({ approved }: { approved: boolean }) {
  useEffect(() => {
    const supabase = createClient();
    supabase.auth.getSession().then(({ data }) => {
      const flag = data.session?.user.app_metadata?.wholesale === true;
      if (data.session && flag !== approved) supabase.auth.refreshSession();
    });
  }, [approved]);
  return null;
}
