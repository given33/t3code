import { normalizeHttpBaseUrl } from "@t3tools/shared/advertisedEndpoint";

export * from "@t3tools/shared/advertisedEndpoint";

export const environmentEndpointUrl = (httpBaseUrl: string, pathname: string): string => {
  if (
    /^[a-z][a-z\d+.-]*:/i.test(pathname) ||
    pathname.startsWith("//") ||
    pathname.includes("\\") ||
    /%(?:2f|5c|25)/i.test(pathname) ||
    pathname
      .split(/[?#]/, 1)[0]
      ?.split("/")
      .some((part) => [".", ".."].includes(decodeURIComponent(part)))
  ) {
    throw new Error("Invalid environment endpoint path.");
  }
  const base = new URL(normalizeHttpBaseUrl(httpBaseUrl));
  const prefix = base.pathname.replace(/\/+$/, "");
  const path = pathname.startsWith("/") ? pathname : `/${pathname}`;
  return new URL(`${prefix}${path}`, base).toString();
};

export const environmentRpcSocketUrl = (wsBaseUrl: string): URL => {
  const base = new URL(wsBaseUrl);
  if (base.protocol !== "ws:" && base.protocol !== "wss:") {
    throw new Error("Invalid WebSocket endpoint.");
  }
  const url = new URL(normalizeHttpBaseUrl(wsBaseUrl));
  const path = url.pathname.replace(/\/+$/, "");
  url.pathname = path.endsWith("/ws") ? path : `${path}/ws`;
  url.protocol = base.protocol;
  return url;
};
