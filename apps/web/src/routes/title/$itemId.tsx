/// Title Detail (PRD 10.3): movie & series detail, seasons, episodes, trailer,
/// playability specs, cast & fix match.
import { createFileRoute, useParams, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@heroui/react";
import { queries } from "@/queries";
import { Page } from "@/components/page";
import { State } from "@/components/state";
import { TitleDetailView } from "@/components/title/title-detail-view";
import { TitleSkeleton } from "@/components/title/title-skeleton";

function TitleRoute() {
  const { itemId } = useParams({ from: Route.id });
  const queryId = /^\d+$/.test(itemId) ? Number(itemId) : itemId;
  const { data, isLoading, isError, refetch } = useQuery(queries.title(queryId));

  if (isLoading) {
    return (
      <Page className="pt-3 sm:pt-4">
        <TitleSkeleton />
      </Page>
    );
  }

  if (isError || !data) {
    return (
      <Page>
        <State
          title="Title not found"
          body="Could not load this title. It may have been removed or the server may be unreachable."
          action={
            <Link to="/">
              <Button>Go to Home</Button>
            </Link>
          }
        />
      </Page>
    );
  }

  return (
    <Page className="pt-3 sm:pt-4">
      <TitleDetailView detail={data} queryId={queryId} onRefresh={() => refetch()} />
    </Page>
  );
}

export const Route = createFileRoute("/title/$itemId")({ component: TitleRoute });
