/// Account settings for the signed-in viewer: profile photo, password, and
/// sign-out. Never assumes administrator access.
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { LogOut } from "@keyline-icons/react";
import { Button, buttonVariants } from "@heroui/react";
import { PasswordInput } from "@/components/password-input";
import { accountRequest, logout, type AccountUser, type AuthDevice } from "@/auth";
import { ProfilePhotoEditor } from "@/components/profile-photo";
import {
  SettingsCard,
  SettingsNote,
  SettingsPage,
  SettingsPair,
  SettingsRow,
  SettingsSection,
} from "@/components/settings/section";

export interface MeResponse {
  user: AccountUser;
  device: AuthDevice;
}

export function AccountPanel({ admin }: { admin: boolean }) {
  const queryClient = useQueryClient();
  const me = useQuery<MeResponse>({
    queryKey: ["account"],
    queryFn: () => accountRequest<MeResponse>("/me"),
  });
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const changePassword = async () => {
    setBusy(true);
    setError("");
    try {
      await accountRequest("/password", { password, newPassword });
      setPassword("");
      setNewPassword("");
      window.location.reload();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not change your password. Check your current password and try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  const user = me.data?.user;
  return (
    <SettingsPage>
      <SettingsPair>
        <SettingsSection
          title="Profile"
          action={
            admin ? (
              <Link
                to="/settings"
                search={{ tab: "users" }}
                className={buttonVariants({ size: "sm", variant: "secondary" })}
              >
                Manage users
              </Link>
            ) : undefined
          }
        >
          <SettingsCard>
            <ProfilePhotoEditor user={user} />
            <SettingsRow label="Role">
              <span className="text-[13px] text-foreground">
                {user?.role === "admin" ? "Administrator" : "User"}
              </span>
            </SettingsRow>
            <SettingsRow label="Maturity limit">
              <span className="text-[13px] text-foreground">
                {user?.maxAge == null
                  ? "No limit"
                  : `Up to ${user.maxAge}${user.blockUnrated ? ", unrated hidden" : ""}`}
              </span>
            </SettingsRow>
          </SettingsCard>
        </SettingsSection>

        <SettingsSection title="Password" description="At least 12 characters.">
          <form
            className="flex flex-1 flex-col overflow-hidden rounded-[1.25rem] bg-surface"
            onSubmit={(event) => {
              event.preventDefault();
              void changePassword();
            }}
          >
            <div className="grid gap-4 p-5">
              <label className="block space-y-1.5">
                <span className="block text-[12px] font-medium text-muted">Current password</span>
                <PasswordInput
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  fullWidth
                />
              </label>
              <label className="block space-y-1.5">
                <span className="block text-[12px] font-medium text-muted">New password</span>
                <PasswordInput
                  required
                  minLength={12}
                  maxLength={128}
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  fullWidth
                />
              </label>
            </div>
            <div className="mt-auto flex flex-wrap items-center justify-end gap-3 border-t border-border/50 px-5 py-3">
              {error && (
                <SettingsNote tone="danger" className="mr-auto">
                  {error}
                </SettingsNote>
              )}
              <Button
                type="submit"
                size="sm"
                isDisabled={busy || !password || newPassword.length < 12}
              >
                {busy ? "Changing…" : "Change password"}
              </Button>
            </div>
          </form>
        </SettingsSection>
      </SettingsPair>

      <SettingsSection title="Session">
        <SettingsCard>
          <SettingsRow label="Sign out of this device" description={me.data?.device.name}>
            <Button
              size="sm"
              variant="secondary"
              onPress={() => {
                void logout().then((result) => {
                  queryClient.clear();
                  if (!result.ok) {
                    setError("Could not reach the server to revoke this session.");
                  }
                  window.location.assign("/");
                });
              }}
            >
              <LogOut size={14} />
              Sign out
            </Button>
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
    </SettingsPage>
  );
}
