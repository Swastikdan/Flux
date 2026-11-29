import type { ErrorBoundaryProps } from "expo-router";
import { Screen, TAB_EDGES } from "@/shared/ui/screen";
import { useClient } from "@/core/client/client-provider";
import { hasLocalCatalog } from "@/core/client/watching-mode";
import { LibraryAttention } from "@/features/catalog/components/library-attention";
import { LibraryScreen } from "@/features/library/library-screen";
import { PageState } from "@/shared/ui/page-state";
import { useMediaNavigation } from "@/shared/navigation/use-media-navigation";

export default function LibrariesRoute() {
  const navigation = useMediaNavigation();
  const { preferences } = useClient();
  return (
    // Tabs crossfade on switch, so the content entrance stays off here.
    <Screen
      edges={TAB_EDGES}
      animated={false}
      header={
        hasLocalCatalog(preferences.mode, preferences.source) && (
          <LibraryAttention />
        )
      }
    >
      <LibraryScreen {...navigation} />
    </Screen>
  );
}

/**
 * A render error in the library used to leave a blank white page. Show what
 * broke and let the user retry instead.
 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  return (
    <Screen edges={TAB_EDGES} animated={false}>
      <PageState
        title="Couldn't open your library"
        message={error.message || "Something went wrong while showing your library."}
        onAction={() => void retry()}
      />
    </Screen>
  );
}
