/// User management lives in its own Server → Users section. Creating an
/// account, changing a role, and granting library access are separate, focused
/// dialogs so the roster stays scannable.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { accountRequest, type AccountUser } from "@/auth";
import { Button } from "@heroui/react";
import { PenLine as Pencil } from "@keyline-icons/react";
import { PageLoader } from "@/components/page-loader";
import { UserAvatar } from "@/components/user-avatar";
import {
  SettingsCard,
  SettingsEmpty,
  SettingsItem,
  SettingsNote,
  SettingsTag,
} from "@/components/settings/section";
import { CreateUserDialog } from "@/components/users/create-user-dialog";
import { EditUserDialog } from "@/components/users/edit-user-dialog";
import { RoleBadge } from "@/components/users/shared";

export function UserManagement({
  creating,
  onCreatingChange,
}: {
  creating: boolean;
  onCreatingChange: (creating: boolean) => void;
}) {
  const me = useQuery({
    queryKey: ["account"],
    queryFn: () => accountRequest<{ user: AccountUser }>("/me"),
  });
  if (me.data?.user.role !== "admin") return null;
  return (
    <Users
      currentUserId={me.data.user.id}
      creating={creating}
      onCreatingChange={onCreatingChange}
    />
  );
}

function Users({
  currentUserId,
  creating,
  onCreatingChange,
}: {
  currentUserId: number;
  creating: boolean;
  onCreatingChange: (creating: boolean) => void;
}) {
  const users = useQuery({
    queryKey: ["users"],
    queryFn: () => accountRequest<{ users: AccountUser[] }>("/users"),
  });
  const [editing, setEditing] = useState<AccountUser | null>(null);

  return (
    <div className="space-y-4">
      {users.isError && <SettingsNote tone="danger">{users.error.message}</SettingsNote>}

      {users.isLoading && !users.data ? (
        <PageLoader label="Loading users" className="min-h-[24vh]" />
      ) : (
        !users.isError && (
          <SettingsCard>
            {users.data?.users.map((user) => (
              <UserRow
                key={`${user.id}:${user.disabled}:${user.role}:${user.maxAge}:${user.blockUnrated}`}
                user={user}
                isSelf={user.id === currentUserId}
                onManage={() => setEditing(user)}
              />
            ))}
            {!users.data?.users.length && (
              <SettingsEmpty>No accounts yet. Create one to let someone sign in.</SettingsEmpty>
            )}
          </SettingsCard>
        )
      )}

      {creating && <CreateUserDialog onClose={() => onCreatingChange(false)} />}
      {editing && (
        <EditUserDialog
          key={editing.id}
          user={editing}
          isSelf={editing.id === currentUserId}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
function UserRow({
  user,
  isSelf,
  onManage,
}: {
  user: AccountUser;
  isSelf: boolean;
  onManage: () => void;
}) {
  const restriction =
    user.maxAge === null
      ? "No maturity limit"
      : `Maturity up to ${user.maxAge}${user.blockUnrated ? " · unrated blocked" : ""}`;
  return (
    <SettingsItem
      leading={<UserAvatar user={user} size={36} />}
      title={user.username}
      tags={
        <>
          {isSelf && <SettingsTag>You</SettingsTag>}
          <RoleBadge role={user.role} />
          {user.disabled && <SettingsTag tone="danger">Disabled</SettingsTag>}
        </>
      }
      meta={user.disabled ? "Cannot sign in until re-enabled" : restriction}
      actions={
        <Button
          variant="secondary"
          size="sm"
          onPress={onManage}
          aria-label={`Manage ${user.username}`}
        >
          <Pencil size={14} />
          <span className="hidden min-[420px]:inline">Manage</span>
        </Button>
      }
    />
  );
}
