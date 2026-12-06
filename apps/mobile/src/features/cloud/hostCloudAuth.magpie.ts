import { useState } from "react";

// Embedded pages expose the host-owned account as unavailable to standalone cloud flows.
export function useAuth(_options?: { readonly treatPendingAsSignedOut?: boolean }) {
  const [auth] = useState(() => ({
    isLoaded: true,
    isSignedIn: false,
    userId: null,
    getToken: async (_options?: unknown): Promise<null> => null,
  }));
  return auth;
}
export function useUser(): {
  readonly user: { readonly primaryEmailAddress?: { readonly emailAddress: string } } | null;
} {
  const [account] = useState(() => ({ user: null }));
  return account;
}
