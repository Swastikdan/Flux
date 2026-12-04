import { useAppDialog } from "@/shared/ui/app-dialog";
import { useEffect,useState } from "react";
import { Linking,Text,View } from "react-native";
import { useOnline } from "@/shared/hooks/use-online";
import { Button } from "@/shared/ui/button";
import { Notice } from "@/shared/ui/notice";
import { Label } from "@/shared/ui/text";
import {
checkForUpdate,
downloadAndInstallUpdate,
getInstalledAppInfo,
openUnknownAppsSettings,
type AppInfo,
type UpdateInfo,
} from "@/features/settings/lib/app-updater";
import { fetchMobilePolicy, manifestUpdate } from "@/features/settings/lib/mobile-update-manifest";
export const LATEST_RELEASE_URL = "https://github.com/Swastikdan/Flux/releases/latest";

export function Updates() {
  const showDialog = useAppDialog();
  const online = useOnline();
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  useEffect(() => {
    void getInstalledAppInfo()
      .then(setInfo)
      .catch((e) => setMessage(String(e)));
  }, []);
  async function check() {
    if (!online) return;
    setBusy(true);
    setMessage("");
    setUpdate(null);
    try {
      const current = await getInstalledAppInfo();
      setInfo(current);
      // Same source as the background check: the release manifest, with the
      // rate-limited GitHub API only when no manifest is published.
      const policy = await fetchMobilePolicy();
      const latest = policy
        ? manifestUpdate(policy, current.versionName, current.versionCode)
        : await checkForUpdate(current);
      setUpdate(latest);
      if (!latest) setMessage("Your app is up to date.");
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function install() {
    if (!online || !update) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await downloadAndInstallUpdate(update, setProgress, () =>
        setMessage("Android installer opened. Confirm installation there."),
      );
      setMessage(result === "installed"
        ? "Update installed. Reopen Flux."
        : "Installation was not completed. Allow Flux to install unknown apps, then retry.");
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }
  return (
    <View className="gap-3">
      <Label>
        {info ? `Installed: ${info.versionName}` : "Reading installed version…"}
      </Label>
      <View className="flex-row gap-3">
        <View className="flex-1">
          <Button
            className="w-full px-3"
            label={busy ? "Please wait…" : "Check update"}
            disabled={!online || busy}
            onPress={() => void check()}
          />
        </View>
        <View className="flex-1">
          <Button
            className="w-full px-3"
            label="Get from GitHub"
            disabled={busy || !online}
            onPress={() => void Linking.openURL(update?.apkUrl ?? LATEST_RELEASE_URL).catch((error) => setMessage(String(error)))}
          />
        </View>
      </View>
      {!online ? <Label>Connect to the internet to check for updates.</Label> : null}
      {update && (
        <>
          <Label>Available: {update.tagName}</Label>
          {!!update.releaseNotes.trim() && (
            <View className="gap-1">
              <Label className="font-archivo-medium">What&apos;s new</Label>
              <Label muted numberOfLines={5}>{update.releaseNotes.trim()}</Label>
            </View>
          )}
          <Button
            primary
            label={progress === 100 ? "Install…" : progress !== null ? "Downloading…" : "Update now"}
            disabled={!online || busy}
            onPress={() => showDialog("Download update?", `Download ${update.tagName}? Android will ask you to confirm installation after the download.`, [
              { text: "Download update", onPress: () => void install() },
            ])}
          />
          <Button
            label="Allow installations"
            disabled={busy}
            onPress={() => void openUnknownAppsSettings().catch((error) => setMessage(String(error)))}
          />
        </>
      )}
      {progress !== null && progress < 100 && (
        <Text className="text-foreground">Downloading: {progress}%</Text>
      )}
      {!!message && <Notice message={message} />}
    </View>
  );
}
