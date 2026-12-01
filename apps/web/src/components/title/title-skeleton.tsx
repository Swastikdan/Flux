/// Loading placeholder for the title detail page.
import { RowSkeleton } from "@/components/skeletons";

/**
 * Mirrors `DetailView`: the rounded hero with genres, logo, meta line,
 * rating, three overview lines and the action buttons along its bottom, then
 * the Top cast card and the "More like this" shelf.
 */
export function TitleSkeleton() {
  return (
    <div className="space-y-8" aria-hidden>
      <section className="hero-shell flex min-h-[30rem] flex-col sm:min-h-[34rem] lg:min-h-[35rem]">
        <div className="skeleton absolute inset-0 !rounded-none" />
        <div className="relative z-10 flex flex-1 flex-col justify-end gap-8 p-5 sm:p-8 lg:p-11">
          <div className="min-w-0 max-w-[44rem]">
            <div className="mb-3.5 flex flex-wrap gap-2">
              <div className="skeleton h-7 w-16 rounded-full" />
              <div className="skeleton h-7 w-20 rounded-full" />
              <div className="skeleton h-7 w-[4.5rem] rounded-full" />
            </div>
            <div className="skeleton mb-4 h-16 w-[280px] max-w-full rounded-lg sm:h-24 sm:w-[380px]" />
            <div className="flex h-4 items-center">
              <div className="skeleton h-3 w-56 rounded" />
            </div>
            <div className="mt-3 flex h-5 items-center">
              <div className="skeleton h-3 w-44 rounded" />
            </div>
            <div className="mt-4 max-w-[42rem] space-y-[0.55rem]">
              <div className="skeleton h-3 w-full rounded" />
              <div className="skeleton h-3 w-[94%] rounded" />
              <div className="skeleton h-3 w-[62%] rounded" />
            </div>
            <div className="mt-5 flex flex-wrap items-center gap-2">
              <div className="skeleton h-11 w-[6.5rem] rounded-full" />
              <div className="skeleton h-11 w-[6rem] rounded-full" />
              <div className="ml-1 flex items-center gap-1.5">
                {[0, 1, 2, 3].map((icon) => (
                  <div key={icon} className="skeleton h-11 w-11 rounded-full" />
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      <div className="space-y-8">
        <section className="min-w-0 overflow-hidden rounded-xl border border-border bg-surface">
          <div className="flex items-center gap-2 px-4 py-3.5">
            <div className="skeleton h-3.5 w-3.5 rounded" />
            <div className="skeleton h-3 w-16 rounded" />
          </div>
          <div className="grid gap-1 p-1.5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {Array.from({ length: 8 }, (_, index) => (
              <div key={index} className="flex min-w-0 items-center gap-2.5 rounded-lg p-1.5">
                <div className="skeleton h-9 w-9 shrink-0 rounded-md" />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="skeleton h-2.5 w-3/5 rounded" />
                  <div className="skeleton h-2 w-2/5 rounded" />
                </div>
              </div>
            ))}
          </div>
        </section>
        <RowSkeleton wide titleWidth="w-36" count={6} />
      </div>
    </div>
  );
}
