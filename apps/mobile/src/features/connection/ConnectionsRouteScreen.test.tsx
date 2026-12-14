import { EnvironmentId } from "@t3tools/contracts";
import { act, type ReactNode, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { MagpieEmbedProvider, useMagpieEmbed } from "../threads/MagpieEmbedContext";
import { ThreadListFilters } from "../home/ThreadListFilters";
import { ConnectionsRouteScreen } from "./ConnectionsRouteScreen";

const harness = vi.hoisted(() => ({
  navigate: vi.fn(),
  goBack: vi.fn(),
  connect: vi.fn(),
  pair: vi.fn(),
  settings: vi.fn(),
  children: ({ children }: { children?: ReactNode }) => children,
  rows: [
    { environmentId: "desk", environmentLabel: "Desk", connectionState: "offline" },
    { environmentId: "cloud", environmentLabel: "Cloud", connectionState: "connected" },
  ],
}));
vi.mock("react-native", () => ({
  View: harness.children,
  Pressable: harness.children,
  ScrollView: harness.children,
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 1 }) }));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({
    goBack: harness.goBack,
    navigate: harness.navigate,
    isFocused: () => true,
  }),
}));
vi.mock("../../components/ui/ScreenScrollView", () => ({
  ScreenScrollView: ({
    children,
    contentContainerStyle,
  }: {
    children: ReactNode;
    contentContainerStyle: { paddingBottom: number };
  }) => (
    <section style={{ paddingBottom: contentContainerStyle.paddingBottom }}>{children}</section>
  ),
}));
vi.mock("../../components/ui/Button", () => ({
  Button: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button onClick={onPress}>{label}</button>
  ),
}));
vi.mock("../../components/ui/AppText", () => ({ AppText: harness.children }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/Chip", () => ({ Chip: harness.children }));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "light" }),
}));
vi.mock("../../components/ui/AppBar", () => ({
  AppBar: ({ actions, onClose }: { actions: { onPress: () => void }[]; onClose: () => void }) => (
    <>
      <button onClick={actions[0]?.onPress}>Add</button>
      <button onClick={onClose}>Close</button>
    </>
  ),
}));
vi.mock("../../state/use-remote-environment-registry", () => ({
  useRemoteConnections: () => ({ connectedEnvironments: harness.rows }),
}));
vi.mock("../../connection/magpieSession", () => ({
  requireMagpieSessionTransport: () => ({ openHostSettings: harness.settings }),
}));
vi.mock("../../state/linkedThread", () => ({
  useConnectLinkedEnvironment: (target: unknown) => {
    harness.pair(target);
    return { connect: harness.connect, state: { phase: "idle" } };
  },
}));
vi.mock("./ConnectionEnvironmentRow", () => ({
  ConnectionEnvironmentRow: ({
    environment,
    onToggle,
    expanded,
  }: {
    environment: { environmentLabel: string };
    onToggle: () => void;
    expanded: boolean;
  }) => (
    <button aria-expanded={expanded} onClick={onToggle}>
      {environment.environmentLabel}
    </button>
  ),
}));
vi.mock("./LinkedEnvironmentsSection", () => ({
  LinkedEnvironmentsSection: ({
    renderAction,
  }: {
    renderAction: (value: { environmentId: string; label: string }) => ReactNode;
  }) => (
    <>
      {renderAction({ environmentId: "desk", label: "Saved" })}
      {renderAction({ environmentId: "new", label: "Peer" })}
    </>
  ),
}));
vi.mock("./PullRequestRoutingSettings", () => ({ PullRequestRoutingSettings: () => null }));
vi.mock("./LinkSeveralEnvironments", () => ({ LinkSeveralEnvironmentsAction: () => null }));
vi.mock("../layout/workspace/ListFilterMenu", () => ({
  ListFilterMenu: ({
    label,
    actions,
    onSelect,
  }: {
    label: string;
    actions: { id: string; title: string }[];
    onSelect: (id: string) => void;
  }) => (
    <div aria-label={label}>
      {actions.map((action) => (
        <button key={action.id} onClick={() => onSelect(action.id)}>
          {action.title}
        </button>
      ))}
    </div>
  ),
}));

function embedded(children: ReactNode) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.clearAllMocks();
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() =>
    root.render(
      <MagpieEmbedProvider
        value={{
          embeddedMode: "magpie-omni",
          environmentId: "desk",
          bottomTabInset: 64,
          permissions: { actions: false, readOnly: true, terminal: false },
        }}
      >
        {children}
      </MagpieEmbedProvider>,
    ),
  );
  return {
    container,
    async press(label: string) {
      const button = Array.from(container.querySelectorAll("button")).find(
        (item) => item.textContent === label,
      );
      expect(button).toBeDefined();
      await act(async () => button!.click());
    },
    [Symbol.dispose]() {
      act(() => root.unmount());
    },
  };
}

it("keeps paired host management and direct T3 pairing available while connected", async () => {
  using screen = embedded(<ConnectionsRouteScreen />);
  await screen.press("Manage environments");
  expect(harness.settings).toHaveBeenCalledOnce();
  await screen.press("Add environment");
  expect(harness.navigate).toHaveBeenCalledWith("ConnectionsNew");
});

it("shows both registered environments and pairs only unsaved links inside the embedded stack", async () => {
  using screen = embedded(<ConnectionsRouteScreen />);
  expect(screen.container.textContent).toContain("DeskCloud");
  expect(screen.container.querySelector("section")?.style.paddingBottom).toBe("82px");
  expect(screen.container.textContent).not.toContain("Connect to Saved");
  await screen.press("Cloud");
  expect(screen.container.querySelector('[aria-expanded="true"]')?.textContent).toBe("Cloud");
  expect(harness.pair).toHaveBeenCalledWith({
    viaEnvironmentId: "cloud",
    environmentId: "new",
    label: "Peer",
  });
  harness.connect
    .mockResolvedValueOnce({ type: "connected" })
    .mockResolvedValueOnce({ type: "manual" });
  await screen.press("Connect to Peer");
  expect(harness.navigate).not.toHaveBeenCalled();
  await screen.press("Connect to Peer");
  await screen.press("Add");
  await screen.press("Close");
  expect(harness.navigate.mock.calls).toEqual([
    ["ConnectionsNew", { linked: "new" }],
    ["ConnectionsNew"],
  ]);
  expect(harness.goBack).toHaveBeenCalledOnce();
});

function Sidebar() {
  const [selected, setSelected] = useState<EnvironmentId | null>(null);
  const embed = useMagpieEmbed(selected);
  return (
    <>
      <output>{embed.permissions?.readOnly ? "native read-only" : "direct"}</output>
      <ThreadListFilters
        environments={harness.rows.map((row) => ({
          environmentId: EnvironmentId.make(row.environmentId),
          label: row.environmentLabel,
          icon: "server.rack",
        }))}
        projects={[]}
        selectedEnvironmentId={selected}
        selectedProjectKey={null}
        onEnvironmentChange={setSelected}
        onProjectChange={vi.fn()}
        gutter={0}
      />
    </>
  );
}

it("filters All environments in place and scopes the native read-only flag to its own host", async () => {
  using screen = embedded(<Sidebar />);
  for (const label of ["Cloud", "Desk", "All environments"]) {
    await screen.press(label);
    expect(screen.container.querySelector("div")?.getAttribute("aria-label")).toBe(label);
    expect(screen.container.querySelector("output")?.textContent).toBe(
      label === "Cloud" ? "direct" : "native read-only",
    );
  }
  expect(harness.navigate).not.toHaveBeenCalled();
  expect(harness.goBack).not.toHaveBeenCalled();
});
