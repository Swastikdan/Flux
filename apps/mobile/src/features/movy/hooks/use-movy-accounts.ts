/**
 * Saved Movy accounts and the active one, with sign-in/creation/removal and
 * quota refreshes, plus the busy/error status the provider shares with
 * downloads. Refs mirror the latest state for async download flows.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { fetchDownloadOptions } from "@/features/movy/lib/api";
import {
  createGeneratedAccount,
  removeAccount,
  setActiveAccount,
  signInExisting,
  updateQuota,
} from "@/features/movy/lib/account";
import { errorMessage } from "@/features/movy/lib/download-request";
import {
  MovyError,
  type MovyAccountRecord,
  type MovyTitleRef,
} from "@/features/movy/lib/types";

export function useMovyAccounts() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<MovyAccountRecord[]>([]);
  const [active, setActive] = useState<MovyAccountRecord | null>(null);
  const accountsRef = useRef(accounts);
  const activeRef = useRef(active);
  useEffect(() => {
    accountsRef.current = accounts;
  }, [accounts]);
  useEffect(() => {
    activeRef.current = active;
  }, [active]);

  const applyAccounts = useCallback(
    (next: MovyAccountRecord[], preferred?: string | null) => {
      setAccounts(next);
      const currentName = preferred ?? activeRef.current?.username ?? null;
      setActive(
        next.find((account) => account.username === currentName) ??
          next[0] ??
          null,
      );
    },
    [],
  );

  const createAccount = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const record = await createGeneratedAccount(accountsRef.current);
      const next = [...accountsRef.current, record];
      applyAccounts(next, record.username);
      return record;
    } catch (cause) {
      const message = errorMessage(cause);
      setError(message);
      throw cause;
    } finally {
      setBusy(false);
    }
  }, [applyAccounts]);

  const signIn = useCallback(
    async (username: string, password: string) => {
      setBusy(true);
      setError(null);
      try {
        const record = await signInExisting(
          accountsRef.current,
          username,
          password,
        );
        const next = [
          ...accountsRef.current.filter(
            (account) => account.username !== record.username,
          ),
          record,
        ];
        applyAccounts(next, record.username);
        return record;
      } catch (cause) {
        setError(errorMessage(cause));
        throw cause;
      } finally {
        setBusy(false);
      }
    },
    [applyAccounts],
  );

  const deleteAccount = useCallback(
    async (username: string) => {
      setBusy(true);
      setError(null);
      try {
        const next = await removeAccount(accountsRef.current, username);
        applyAccounts(next, next[0]?.username);
      } catch (cause) {
        setError(errorMessage(cause));
      } finally {
        setBusy(false);
      }
    },
    [applyAccounts],
  );

  const selectAccount = useCallback(async (username: string) => {
    await setActiveAccount(username);
    setActive(
      accountsRef.current.find((account) => account.username === username) ??
        null,
    );
  }, []);

  const refreshQuota = useCallback(async (ref?: MovyTitleRef | null) => {
    const account = activeRef.current;
    if (!account) return;
    try {
      if (ref) {
        const reply = await fetchDownloadOptions(account, ref);
        const next = await updateQuota(
          accountsRef.current,
          account.username,
          reply.quota,
        );
        applyAccounts(next, account.username);
      }
    } catch (cause) {
      if (cause instanceof MovyError && cause.code === "auth") {
        setError("The download account is not signed in.");
      }
    }
  }, [applyAccounts]);

  const loadOptions = useCallback(
    async (ref: MovyTitleRef) => {
      const account = activeRef.current;
      if (!account) {
        throw new MovyError(
          "auth",
          "Create or sign in to a download account first.",
        );
      }
      const reply = await fetchDownloadOptions(account, ref);
      const next = await updateQuota(
        accountsRef.current,
        account.username,
        reply.quota,
      );
      applyAccounts(next, account.username);
      return reply;
    },
    [applyAccounts],
  );

  return {
    busy,
    setBusy,
    error,
    setError,
    accounts,
    active,
    accountsRef,
    activeRef,
    applyAccounts,
    createAccount,
    signIn,
    deleteAccount,
    selectAccount,
    refreshQuota,
    loadOptions,
  };
}
