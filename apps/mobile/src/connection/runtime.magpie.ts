import { Connection } from "@t3tools/client-runtime/connection";
import { ShellSnapshotLoader } from "@t3tools/client-runtime/state/shell";
import { PullRequestDiffLoader } from "@t3tools/client-runtime/state/pull-requests";
import {
  BoundedThreadSnapshotLoader,
  ThreadHistoryController,
} from "@t3tools/client-runtime/state/threads";
import * as Layer from "effect/Layer";
import { Atom } from "effect/reactivity";
import * as Runtime from "../lib/runtime.magpie";
import * as Platform from "./platform.magpie";
import * as BackgroundActivity from "./background-activity";

const client = Layer.mergeAll(
  PullRequestDiffLoader.layer,
  BoundedThreadSnapshotLoader.layer,
  ShellSnapshotLoader.layer,
  ThreadHistoryController.layer,
).pipe(
  Layer.provideMerge(
    Connection.layerWithOptions({
      omitKeybindings: true,
      usageLimitSources: true,
      usageLimitsCommand: true,
      providerCatalogsOnDemand: true,
      providerCatalogDigests: true,
      providerStatusDeltas: true,
    }),
  ),
  Layer.provideMerge(
    Layer.mergeAll(Platform.layer, BackgroundActivity.layerObserver).pipe(
      Layer.provideMerge(Runtime.layer),
    ),
  ),
);
export const connectionAtomRuntime = Atom.runtime(
  BackgroundActivity.layerReporter.pipe(Layer.provideMerge(client)),
);
