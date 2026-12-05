import { expect, it } from "vite-plus/test";
import { act, render } from "../../../test/render";
import { useNativeNav } from "./useNativeNav";

function NativeNavState() {
  return <output>{useNativeNav() ? "expanded" : "browser"}</output>;
}

it.each([false, true])(
  "reads the native marker on mount (%s) and follows changes",
  async (nativeNav) => {
    const root = document.documentElement;
    const original = root.getAttribute("data-t3m-native-nav");
    using _marker = {
      [Symbol.dispose]: () => {
        if (original === null) root.removeAttribute("data-t3m-native-nav");
        else root.setAttribute("data-t3m-native-nav", original);
      },
    };
    root.toggleAttribute("data-t3m-native-nav", nativeNav);
    // This hook observes the shell, with no route dependencies.
    await using screen = await render(<NativeNavState />, { router: false });
    await expect
      .element(screen.getByRole("status"))
      .toHaveTextContent(nativeNav ? "expanded" : "browser");
    await act(() => root.toggleAttribute("data-t3m-native-nav", !nativeNav));
    await expect
      .element(screen.getByRole("status"))
      .toHaveTextContent(nativeNav ? "browser" : "expanded");
    await act(() => root.toggleAttribute("data-t3m-native-nav", nativeNav));
    await expect
      .element(screen.getByRole("status"))
      .toHaveTextContent(nativeNav ? "expanded" : "browser");
  },
);
