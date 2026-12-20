import { SettingsPanel } from "@/components/account/settings-panel";
import { PhoneLoginLink } from "@/components/account/phone-login-link";
import { PHONE_AUTH_ENABLED } from "@/lib/env";
import { getProfile, getUser } from "@/lib/auth";
import { getI18n } from "@/i18n/server";

export async function generateMetadata() {
  const { t } = await getI18n();
  return { title: t.account.settings.title };
}

export default async function SettingsPage() {
  const [profile, user] = await Promise.all([getProfile(), getUser()]);
  return (
    <div className="space-y-8">
      <SettingsPanel marketing={profile?.marketing_opt_in ?? false} email={user?.email ?? ""} />
      {PHONE_AUTH_ENABLED && <PhoneLoginLink current={user?.phone ? `+${user.phone.replace(/^\+/, "")}` : null} />}
    </div>
  );
}
