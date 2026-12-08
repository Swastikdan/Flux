/// Pieces shared by the user roster and its create/edit dialogs.
import { ShieldCheck } from "@keyline-icons/react";
import type { AccountUser } from "@/auth";
import { SettingsTag } from "@/components/settings/section";

export const ERROR_TEXT = "text-danger-soft-foreground";

/** Role and restriction badges, shared by the roster and the editor header. */
export function RoleBadge({ role }: { role: AccountUser["role"] }) {
  return (
    <SettingsTag>
      {role === "admin" && <ShieldCheck size={12} aria-hidden />}
      {role === "admin" ? "Administrator" : "User"}
    </SettingsTag>
  );
}
