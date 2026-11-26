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
  return `${value.toFixed(decimals).replace(/\.0$/, "")} GiB`;
}

export function formatGBDecimal(bytes: number, decimals: number = 1): string {
  const value = bytesToGBDecimal(bytes, decimals);
  return `${value.toFixed(decimals).replace(/\.0$/, "")} GB`;
}
