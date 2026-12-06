export const isEnabled = false;
export async function readLogEntriesAsync(_windowMs: number): Promise<never> {
  throw new Error("Update logs are managed by the host app.");
}
