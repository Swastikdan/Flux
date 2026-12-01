/** Shared status and dialogs a settings page receives from `SettingsScreen`. */

import type { OptionPickerState } from "@/features/settings/components/option-picker";

export interface SettingsActions {
  /** True while an `action` runs; pages disable their own actions meanwhile. */
  busy: boolean;
  /** Run one action at a time; non-cancel errors become the page message. */
  action: (fn: () => Promise<void>, key?: string) => Promise<void>;
  /** The key passed to the running `action`, or "". */
  activeAction: string;
  setMessage: (message: string) => void;
  setPicker: (picker: OptionPickerState | null) => void;
}
