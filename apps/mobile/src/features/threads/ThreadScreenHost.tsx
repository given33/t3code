import { MagpieThreadDetailsWebView } from "./MagpieThreadDetailsWebView";
import {
  createContext,
  Fragment,
  isValidElement,
  useContext,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { View } from "react-native";

import { useAppForeground } from "../../lib/appState";
import { useWarmSurface } from "../layout/useWarmSurface";
import { MagpieExternalKeyboardOverlayContext, useMagpieEmbed } from "./MagpieEmbedContext";
import { useMagpieCanvasColor } from "./magpieTheme";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { ThreadDetailScreen, type ThreadDetailScreenProps } from "./ThreadDetailScreen";

type RetainedDetails = React.ComponentProps<typeof MagpieThreadDetailsWebView>;

function createDetailsStore() {
  const listeners = new Set<() => void>();
  let current: { details: RetainedDetails; active: boolean } | null = null;
  let owner: object | null = null;
  const publish = (details: RetainedDetails, active: boolean) => {
    current = { details, active };
    for (const listener of listeners) listener();
  };
  return {
    getSnapshot: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    show(source: object, details: RetainedDetails) {
      owner = source;
      publish(details, true);
    },
    hide(source: object) {
      if (owner !== source || !current) return;
      owner = null;
      publish({ ...current.details, visible: false }, false);
    },
  };
}

const DetailsContext = createContext<ReturnType<typeof createDetailsStore> | null>(null);

export function MagpieDetailsHost({ children }: { readonly children: ReactNode }) {
  const [store] = useState(createDetailsStore);
  return (
    <DetailsContext value={store}>
      {children}
      <DetailsOutlet store={store} />
    </DetailsContext>
  );
}

function DetailsOutlet({ store }: { readonly store: ReturnType<typeof createDetailsStore> }) {
  const entry = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const details = entry?.details;
  const foreground = useAppForeground();
  const warm = useWarmSurface(entry?.active === true, details?.visible === true, foreground);
  return foreground && warm && details ? <MagpieThreadDetailsWebView {...details} /> : null;
}

type ThreadScreenContent =
  | {
      readonly props: ThreadDetailScreenProps;
      readonly detailsVisible: boolean;
      readonly header?: ReactNode;
      readonly footer?: ReactNode;
      readonly overlay?: ReactNode;
    }
  | {
      readonly fallback: ReactNode;
      readonly header?: ReactNode;
      readonly footer?: ReactNode;
      readonly overlay?: ReactNode;
    };

type Handler = (...args: never[]) => unknown;

function createThreadScreenStore() {
  let current: ThreadScreenContent | null = null;
  // One function per handler prop that calls the controller's latest handler, so a handler the
  // controller recreates does not re-render the thread screen. Each thread gets its own set, so a
  // send that awaits before calling its handler still reaches the thread it started on.
  let handlers = {
    thread: null as string | null,
    latest: {} as Record<string, unknown>,
    stable: new Map<string, Handler>(),
  };
  const handler = (key: string) => {
    const set = handlers;
    let stable = set.stable.get(key);
    if (stable === undefined) {
      stable = (...args) => (set.latest[key] as Handler | undefined)?.(...args);
      set.stable.set(key, stable);
    }
    return stable;
  };
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => current,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    publish: (content: ThreadScreenContent) => {
      let next = content;
      if ("props" in content) {
        const latest = content.props as unknown as Record<string, unknown>;
        const thread = threadKey(content.props);
        if (thread !== handlers.thread) handlers = { thread, latest, stable: new Map() };
        else handlers.latest = latest;
        const shown = current !== null && "props" in current ? current : null;
        const shownProps = (shown?.props ?? {}) as Record<string, unknown>;
        // Controllers rebuild arrays and records with the same contents on most renders; the
        // screen keeps the ones it has, so its memoized feed and composer skip the update.
        const props = Object.fromEntries(
          Object.entries(latest).map(([key, value]) => [
            key,
            typeof value === "function"
              ? handler(key)
              : sameContents(shownProps[key], value)
                ? shownProps[key]
                : value,
          ]),
        ) as unknown as ThreadDetailScreenProps;
        const sameProps = shown !== null && shallowEqual(shown.props, props);
        // Unchanged props keep their identity, so only the header re-renders when it alone changed.
        if (
          sameProps &&
          shown.detailsVisible === content.detailsVisible &&
          shown.header === content.header &&
          shown.footer === content.footer &&
          shown.overlay === content.overlay
        )
          return;
        next = {
          ...content,
          props: sameProps ? shown.props : props,
        };
      }
      current = next;
      for (const listener of listeners) listener();
    },
  };
}

function threadKey(props: ThreadDetailScreenProps): string | null {
  const thread = props.selectedThread as ThreadDetailScreenProps["selectedThread"] | undefined;
  return thread === undefined ? null : `${thread.environmentId}:${thread.id}`;
}

function sameContents(previous: unknown, next: unknown): boolean {
  if (Object.is(previous, next)) return true;
  if (Array.isArray(previous) && Array.isArray(next)) {
    return previous.length === next.length && previous.every((item, index) => item === next[index]);
  }
  return isPlainRecord(previous) && isPlainRecord(next) && shallowEqual(previous, next);
}

function isPlainRecord(value: unknown): value is object {
  if (typeof value !== "object" || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function shallowEqual(previous: object, next: object): boolean {
  const previousRecord = previous as Record<string, unknown>;
  const nextRecord = next as Record<string, unknown>;
  const keys = Object.keys(nextRecord);
  return (
    keys.length === Object.keys(previousRecord).length &&
    keys.every(
      (key) =>
        Object.hasOwn(previousRecord, key) && Object.is(previousRecord[key], nextRecord[key]),
    )
  );
}

const ThreadScreenContext = createContext<ReturnType<typeof createThreadScreenStore> | null>(null);

function ThreadScreenOutlet() {
  const store = useContext(ThreadScreenContext)!;
  const inheritedOverlayOpen = useContext(MagpieExternalKeyboardOverlayContext);
  const content = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const screenProps = content && "props" in content ? content.props : null;
  if (content === null) return null;
  const fallback = "fallback" in content ? content.fallback : null;
  const externalOverlayOpen =
    inheritedOverlayOpen ||
    Boolean(content.footer || content.overlay || ("props" in content && content.detailsVisible));
  return (
    <>
      {content.header}
      <MagpieExternalKeyboardOverlayContext value={externalOverlayOpen}>
        <ScreenContent surface="canvas">
          {screenProps === null ? fallback : <ThreadDetailScreen {...screenProps} />}
        </ScreenContent>
      </MagpieExternalKeyboardOverlayContext>
      {content.footer}
      {content.overlay}
    </>
  );
}

// Controllers can change from draft to live without replacing the native screen,
// the keyboard host, or the editor. Publish before paint to avoid an intermediate frame.
export function ThreadScreenHost({
  children,
  allowDetails = true,
}: {
  readonly children: ReactNode;
  readonly allowDetails?: boolean;
}) {
  const [store] = useState(createThreadScreenStore);
  const details = useContext(DetailsContext);
  const embedded = useMagpieEmbed().embeddedMode === "magpie-omni";
  const canvas = useMagpieCanvasColor();
  return (
    <ThreadScreenContext.Provider value={store}>
      <DetailsContext value={allowDetails ? details : null}>{children}</DetailsContext>
      <View
        className={embedded ? "flex-1" : "flex-1 bg-screen android:bg-header"}
        style={embedded ? { backgroundColor: canvas } : undefined}
      >
        <ThreadScreenOutlet />
      </View>
    </ThreadScreenContext.Provider>
  );
}

/** Handler props reach the screen as stable functions; call them from handlers and effects only. */
export function ThreadScreenBinding({
  header,
  footer,
  overlay,
  details,
  ...props
}: ThreadDetailScreenProps & {
  readonly header?: ReactNode;
  readonly footer?: ReactNode;
  readonly overlay?: ReactNode;
  readonly details?: RetainedDetails;
}) {
  const store = useContext(ThreadScreenContext)!;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the route's thread screen props to the external store the outlet reads
  useLayoutEffect(() => {
    store.publish({
      props: { ...props, hasFloatingHeader: Boolean(header) },
      detailsVisible: Boolean(details?.visible),
      header,
      footer,
      overlay:
        isValidElement<{ children?: ReactNode }>(overlay) &&
        overlay.type === Fragment &&
        !overlay.props.children
          ? null
          : overlay,
    });
  });
  return details ? <DetailsBinding {...details} /> : null;
}

function DetailsBinding(details: RetainedDetails) {
  const store = useContext(ThreadScreenContext)!;
  const sharedDetails = useContext(DetailsContext);
  const { environmentId, threadId, visible, subagents, onClose, onOpenExternal, onOpenSubagent } =
    details;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep the shared WebView bound only to the focused route and release ownership on blur.
  useLayoutEffect(() => {
    if (!sharedDetails) return;
    sharedDetails.show(store, {
      environmentId,
      threadId,
      visible,
      subagents,
      onClose,
      onOpenExternal,
      onOpenSubagent,
    });
    return () => sharedDetails.hide(store);
  }, [
    store,
    sharedDetails,
    environmentId,
    threadId,
    visible,
    subagents,
    onClose,
    onOpenExternal,
    onOpenSubagent,
  ]);
  return null;
}

export function ThreadScreenFallback({
  children,
  header,
}: {
  readonly children: ReactNode;
  readonly header?: ReactNode;
}) {
  const store = useContext(ThreadScreenContext)!;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the fallback content and header to the external store the outlet reads
  useLayoutEffect(() => {
    store.publish({ fallback: children, header });
  });
  return null;
}
