import type { ReactNode } from "react";

// Same public signature as CloudAuthProvider.tsx, without importing or initializing Clerk.
// Magpie owns local host authentication; this provider never activates a cloud account.
export function CloudAuthProvider(props: { readonly children: ReactNode }) {
  return props.children;
}
