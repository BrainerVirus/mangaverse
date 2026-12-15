/**
 * Per-install Electron session partitions (S14b, proposal §4 T4). Each active
 * provider installation gets a partition named from its identity and digest;
 * rotating or removing an installation clears the old partition so cookies
 * from a previous recipe revision cannot bleed into the next one.
 */
export interface ProviderPartitionSession {
  clearStorageData(): Promise<void>;
  closeAllConnections?(): void;
}

export interface ProviderPartitionManager {
  ensure(partition: string): void;
  clear(partition: string): void;
}

export const NOOP_PROVIDER_PARTITIONS: ProviderPartitionManager = {
  ensure: () => undefined,
  clear: () => undefined,
};

export function createElectronProviderPartitions(
  fromPartition: (partition: string) => ProviderPartitionSession,
): ProviderPartitionManager {
  return {
    ensure(partition) {
      // Materialize the partition for this installation; provider HTTP itself
      // still goes through main's pinned Node transport, not Chromium's jar.
      fromPartition(partition);
    },
    clear(partition) {
      const session = fromPartition(partition);
      session.closeAllConnections?.();
      void session.clearStorageData().catch(() => undefined);
    },
  };
}
