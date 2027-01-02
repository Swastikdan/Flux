/// Pieces shared by the user roster and its create/edit dialogs.
import { ShieldCheck } from "@keyline-icons/react";
import type { AccountUser } from "@/auth";
import { SettingsTag } from "@/components/settings/section";

/** Matches the server's username rule. The hyphen must be escaped: browsers
 * ignore the whole pattern otherwise. */
export const USERNAME_INPUT = {
  minLength: 3,
  maxLength: 40,
  pattern: "[a-zA-Z0-9][a-zA-Z0-9._\\-]{2,39}",
  title: "3 to 40 letters, numbers, dots, underscores or hyphens",
};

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
