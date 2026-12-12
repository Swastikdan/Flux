/// Watched/unwatched and clear-progress mutations shared by the title hero
/// and the episode list.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/client";

export type TitleWatchMutations = ReturnType<typeof useTitleWatch>;

export function useTitleWatch(queryId: number | string) {
  const queryClient = useQueryClient();

  // Watch state mutations. `setWatched` can mark *and* unmark; clearing removes
  // the row so the title drops out of Continue Watching entirely.
  const invalidateWatch = () => {
    queryClient.invalidateQueries({ queryKey: ["title", queryId] });
    queryClient.invalidateQueries({ queryKey: ["home"] });
    queryClient.invalidateQueries({ queryKey: ["items"] });
  };

  const watchMutation = useMutation({
    mutationFn: (vars: { itemId: number; played: boolean }) =>
      api.setWatched(vars.itemId, vars.played),
    onSuccess: invalidateWatch,
  });

  const clearWatchMutation = useMutation({
    mutationFn: (targetId: number) => api.clearWatch(targetId),
    onSuccess: invalidateWatch,
  });

  return { watchMutation, clearWatchMutation };
}
