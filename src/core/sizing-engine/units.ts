export const BYTES_PER_KIB = 1024;
export const BYTES_PER_MIB = 1024 ** 2;
export const BYTES_PER_GIB = 1024 ** 3;
export const BYTES_PER_GB_DECIMAL = 1_000_000_000;

export function gibToBytes(gib: number): number {
  return Math.max(0, Math.round(gib * BYTES_PER_GIB));
}

export function gbDecimalToBytes(gb: number): number {
  return Math.max(0, Math.round(gb * BYTES_PER_GB_DECIMAL));
}

export function bytesToMiB(bytes: number, decimals: number = 1): number {
  const factor = 10 ** decimals;
  return Math.round((bytes / BYTES_PER_MIB) * factor) / factor;
}

export function bytesToGiB(bytes: number, decimals: number = 2): number {
  const factor = 10 ** decimals;
  return Math.round((bytes / BYTES_PER_GIB) * factor) / factor;
}

export function bytesToGBDecimal(bytes: number, decimals: number = 2): number {
  const factor = 10 ** decimals;
  return Math.round((bytes / BYTES_PER_GB_DECIMAL) * factor) / factor;
}

export function formatGiB(bytes: number, decimals: number = 1): string {
  const value = bytesToGiB(bytes, decimals);
  return `${value.toFixed(decimals).replace(/\.0+$/, "")} GiB`;
}

export function formatMiB(bytes: number, decimals: number = 0): string {
  const value = bytesToMiB(bytes, decimals);
  const formatted =
    decimals === 0
      ? Math.round(value).toLocaleString("en-US")
      : value.toFixed(decimals).replace(/\.0+$/, "");
  return `${formatted} MiB`;
}

/**
 * Displays small footprints (< 1 GiB) in exact MiB (e.g., `224 MiB`, `50 MiB`)
 * instead of rounding down to opaque `0.2 GiB`, and larger footprints in GiB.
 */
export function formatMemoryAuto(bytes: number, gibDecimals: number = 2): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MiB";
  if (bytes < BYTES_PER_GIB) {
    const mib = bytes / BYTES_PER_MIB;
    if (mib >= 10) return `${Math.round(mib).toLocaleString("en-US")} MiB`;
    return `${(Math.round(mib * 10) / 10).toFixed(1).replace(/\.0$/, "")} MiB`;
  }
  const gib = bytesToGiB(bytes, gibDecimals);
  return `${gib.toFixed(gibDecimals).replace(/\.0+$/, "").replace(/(\.\d*[1-9])0+$/, "$1")} GiB`;
}

export function formatGBDecimal(bytes: number, decimals: number = 1): string {
  const value = bytesToGBDecimal(bytes, decimals);
  return `${value.toFixed(decimals).replace(/\.0+$/, "")} GB`;
}

export function formatDownloadEtaSeconds(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "<1s";
  if (seconds < 60) return `~${Math.max(1, Math.round(seconds))}s`;
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `~${mins} min`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `~${hrs}h ${remMins}m` : `~${hrs}h`;
}

/**
 * Single source of truth for wall-clock download times assuming ~85% TCP goodput.
 */
export function estimateCanonicalDownloadTimes(
  bytes: number,
  customLinkMbps?: number | null
): {
  readonly at100Mbps: string;
  readonly at1Gbps: string;
  readonly atCustomLink?: string;
  readonly summary: string;
} {
  const bits = Math.max(0, bytes) * 8;
  const goodputFactor = 0.85;
  const at100Mbps = formatDownloadEtaSeconds(bits / (100_000_000 * goodputFactor));
  const at1Gbps = formatDownloadEtaSeconds(bits / (1_000_000_000 * goodputFactor));
  const atCustomLink =
    typeof customLinkMbps === "number" &&
    Number.isFinite(customLinkMbps) &&
    customLinkMbps > 0
      ? formatDownloadEtaSeconds(bits / (customLinkMbps * 1_000_000 * goodputFactor))
      : undefined;

  return {
    at100Mbps,
    at1Gbps,
    ...(atCustomLink ? { atCustomLink } : {}),
    summary: `${at100Mbps} @ 100 Mbps · ${at1Gbps} @ 1 Gbps`,
  };
}
