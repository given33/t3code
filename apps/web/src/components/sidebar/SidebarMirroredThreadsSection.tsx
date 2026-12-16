import type { MirroredCatalogEntry } from "@t3tools/client-runtime/linked-thread";
import { Link } from "@tanstack/react-router";
import { T } from "gt-react";
import { CloudOffIcon } from "lucide-react";

import { linkedThreadRouteParams } from "../../linkedThreadSurface";
import { SidebarGroup } from "../ui/sidebar";

export function SidebarMirroredThreadsSection({
  entries,
  onOpen,
}: {
  readonly entries: readonly MirroredCatalogEntry[];
  readonly onOpen: () => void;
}) {
  if (entries.length === 0) return null;
  return (
    <SidebarGroup>
      <h3 className="flex items-center gap-1.5 px-2 py-1 text-xs font-medium text-muted-foreground">
        <CloudOffIcon className="size-3.5" aria-hidden />
        <T>Offline mirrors</T>
      </h3>
      {entries.map(({ viaEnvironmentId, entry }) => (
        <Link
          key={entry.canonicalThreadId}
          to="/linked/$viaEnvironmentId/$linkedEnvironmentId/$linkedThreadId"
          params={linkedThreadRouteParams({
            viaEnvironmentId,
            environmentId: entry.sourceEnvironmentId,
            threadId: entry.sourceThreadId,
          })}
          search={{}}
          onClick={onOpen}
          className="flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 hover:bg-accent aria-[current=page]:bg-accent"
        >
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-sm">{entry.title}</span>
            <span className="truncate text-xs text-muted-foreground">
              {entry.project.title} · {entry.sourceEnvironmentLabel}
            </span>
          </span>
          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-2xs text-muted-foreground">
            <T>Offline mirror</T>
          </span>
        </Link>
      ))}
    </SidebarGroup>
  );
}
