import type {
  GgufQuantDistributionEntry,
  ParsedGgufHeader,
  ParsedSafetensorsHeader,
  ParsedTensorEntry,
  StructuralWeightBuckets,
} from "./types";

const SAFETENSORS_DTYPE_BITS: Readonly<Record<string, number>> = {
  F64: 64,
  I64: 64,
  U64: 64,
  F32: 32,
  I32: 32,
  U32: 32,
  F16: 16,
  BF16: 16,
  I16: 16,
  U16: 16,
  F8_E4M3: 8,
  F8_E5M2: 8,
  F8_E8M0: 8,
  I8: 8,
  U8: 8,
  BOOL: 8,
  F4: 4,
  I4: 4,
  U4: 4,
};

const MAX_SAFETENSORS_HEADER_BYTES = 64 * 1024 * 1024; // 64 MiB safety ceiling

/**
 * Decodes the little-endian `uint64` header length from the first 8 bytes of a `.safetensors` file.
 */
export function parseSafetensorsHeaderLength(first8Bytes: Uint8Array): number {
  if (first8Bytes.byteLength < 8) {
    throw new Error("Safetensors header length prefix requires at least 8 bytes.");
  }
  const view = new DataView(
    first8Bytes.buffer,
    first8Bytes.byteOffset,
    first8Bytes.byteLength
  );
  const lenBig = view.getBigUint64(0, true);
  if (lenBig <= 0n || lenBig > BigInt(MAX_SAFETENSORS_HEADER_BYTES)) {
    throw new Error(`Invalid safetensors header length: ${lenBig.toString()}`);
  }
  return Number(lenBig);
}

/**
 * Parses a UTF-8 Safetensors JSON header manifest, computing exact byte size per tensor
 * from `data_offsets[1] - data_offsets[0]` and cross-checking against `prod(shape) * dtypeBytes`.
 */
export function parseSafetensorsHeaderJson(
  jsonText: string,
  shardFilename?: string
): ParsedSafetensorsHeader {
  const parsed = JSON.parse(jsonText) as Record<string, unknown>;
  const metadata: Record<string, string> = {};
  const tensors: ParsedTensorEntry[] = [];
  const dtypeBreakdown: Record<string, number> = {};

  let totalTensorBytes = 0;
  let totalParamCount = 0;
  let offsetMismatches = 0;

  for (const [key, rawVal] of Object.entries(parsed)) {
    if (key === "__metadata__") {
      if (rawVal && typeof rawVal === "object") {
        for (const [mk, mv] of Object.entries(rawVal as Record<string, unknown>)) {
          if (typeof mv === "string") metadata[mk] = mv;
        }
      }
      continue;
    }

    if (!rawVal || typeof rawVal !== "object") continue;
    const entry = rawVal as {
      dtype?: unknown;
      shape?: unknown;
      data_offsets?: unknown;
    };
    const dtype = typeof entry.dtype === "string" ? entry.dtype.toUpperCase() : "UNKNOWN";
    const shape = Array.isArray(entry.shape)
      ? entry.shape.filter((d): d is number => typeof d === "number" && Number.isFinite(d) && d >= 0)
      : [];
    const offsets =
      Array.isArray(entry.data_offsets) &&
      entry.data_offsets.length === 2 &&
      typeof entry.data_offsets[0] === "number" &&
      typeof entry.data_offsets[1] === "number"
        ? ([entry.data_offsets[0], entry.data_offsets[1]] as const)
        : null;

    if (!offsets) continue;
    const byteLength = Math.max(0, offsets[1] - offsets[0]);
    const elemCount =
      shape.length === 0
        ? 1
        : shape.reduce((acc, dim) => acc * dim, 1);

    const bits = SAFETENSORS_DTYPE_BITS[dtype] ?? null;
    const expectedByteLength =
      bits !== null ? Math.ceil((elemCount * bits) / 8) : null;

    if (expectedByteLength !== null && expectedByteLength !== byteLength) {
      offsetMismatches++;
    }

    tensors.push({
      name: key,
      dtype,
      shape,
      byteLength,
      expectedByteLength,
      shardFilename,
    });

    totalTensorBytes += byteLength;
    totalParamCount += elemCount;
    dtypeBreakdown[dtype] = (dtypeBreakdown[dtype] ?? 0) + elemCount;
  }

  return {
    headerByteLength: new TextEncoder().encode(jsonText).byteLength,
    metadata,
    tensors,
    totalTensorBytes,
    totalParamCount,
    dtypeBreakdown,
    offsetMismatches,
  };
}

export type BinaryHeaderFetchResult<T> =
  | { readonly ok: true; readonly header: T }
  | { readonly ok: false; readonly reason: string; readonly statusCode?: number };

const MAX_REDIRECT_HOPS = 5;

function getOriginSafe(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/**
 * Executes an HTTP `Range` request with explicit manual redirect resolution (up to 5 hops),
 * preserving the `Range` header across Hugging Face 302 redirects to LFS / Xet storage
 * while stripping `Authorization` on cross-origin hops so presigned URLs never fail.
 */
export async function fetchRangeWithRedirects(
  url: string,
  rangeHeader: string,
  options?: {
    readonly fetchFn?: typeof fetch;
    readonly headers?: Record<string, string>;
    readonly timeoutMs?: number;
  }
): Promise<
  | { readonly ok: true; readonly bytes: Uint8Array; readonly status: number }
  | { readonly ok: false; readonly reason: string; readonly statusCode?: number }
> {
  const fetchImpl = options?.fetchFn ?? fetch;
  const timeoutMs = options?.timeoutMs ?? 6_000;
  const initialOrigin = getOriginSafe(url);
  let currentUrl = url;

  const deadline = Date.now() + timeoutMs;

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      return { ok: false, reason: `Timed out after ${timeoutMs}ms waiting for ${rangeHeader}` };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), remainingMs);
    try {
      const currentOrigin = getOriginSafe(currentUrl);
      const isSameOrigin =
        initialOrigin !== null && currentOrigin !== null && initialOrigin === currentOrigin;

      const reqHeaders: Record<string, string> = {};
      for (const [k, v] of Object.entries(options?.headers ?? {})) {
        if (!isSameOrigin && k.toLowerCase() === "authorization") {
          continue;
        }
        reqHeaders[k] = v;
      }
      reqHeaders.Range = rangeHeader;

      const res = await fetchImpl(currentUrl, {
        method: "GET",
        headers: reqHeaders,
        redirect: "manual",
        signal: controller.signal,
      });

      if (
        res.status === 301 ||
        res.status === 302 ||
        res.status === 303 ||
        res.status === 307 ||
        res.status === 308
      ) {
        const location = res.headers.get("location");
        if (!location) {
          return {
            ok: false,
            reason: `HTTP ${res.status} redirect missing Location header`,
            statusCode: res.status,
          };
        }
        currentUrl = new URL(location, currentUrl).toString();
        continue;
      }

      if (!res.ok && res.status !== 206) {
        return {
          ok: false,
          reason: `HTTP ${res.status} for Range ${rangeHeader}`,
          statusCode: res.status,
        };
      }

      const buf = await res.arrayBuffer();
      return { ok: true, bytes: new Uint8Array(buf), status: res.status };
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") {
        return {
          ok: false,
          reason: `Timed out after ${timeoutMs}ms on Range ${rangeHeader}`,
        };
      }
      return {
        ok: false,
        reason: err instanceof Error ? err.message : "Network error during Range fetch",
      };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    ok: false,
    reason: `Exceeded ${MAX_REDIRECT_HOPS} redirects while resolving ${rangeHeader}`,
  };
}

/**
 * Runs an async worker over `items` with bounded concurrency and an optional global deadline.
 */
export async function mapWithBoundedConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
  options?: {
    readonly deadlineMs?: number;
    readonly onTimeoutItem?: (item: T, index: number) => R;
  }
): Promise<R[]> {
  if (items.length === 0) return [];
  const safeConcurrency = Math.max(1, Math.min(concurrency, items.length));
  const results = new Array<R>(items.length);
  const deadline =
    typeof options?.deadlineMs === "number" && options.deadlineMs > 0
      ? Date.now() + options.deadlineMs
      : null;

  let nextIdx = 0;

  const runSlot = async (): Promise<void> => {
    while (true) {
      const idx = nextIdx;
      nextIdx += 1;
      if (idx >= items.length) return;
      const item = items[idx]!;
      if (deadline !== null && Date.now() >= deadline) {
        if (options?.onTimeoutItem) {
          results[idx] = options.onTimeoutItem(item, idx);
        }
        continue;
      }
      results[idx] = await worker(item, idx);
    }
  };

  await Promise.all(Array.from({ length: safeConcurrency }, () => runSlot()));
  return results;
}

const SAFETENSORS_SINGLE_SHOT_BYTES = 131_072; // 128 KiB single-shot header probe

/**
 * Fetches and parses a `.safetensors` binary header via a single-shot 128 KiB HTTP `Range`
 * request (`bytes=0-131071`) with explicit redirect handling, issuing a second `Range` fetch
 * ONLY when parsed header length `N > 131064`. Never silently swallows errors.
 */
export async function fetchSafetensorsHeaderDetailed(
  url: string,
  options?: {
    readonly fetchFn?: typeof fetch;
    readonly headers?: Record<string, string>;
    readonly shardFilename?: string;
    readonly timeoutMs?: number;
  }
): Promise<BinaryHeaderFetchResult<ParsedSafetensorsHeader>> {
  const initialRes = await fetchRangeWithRedirects(
    url,
    `bytes=0-${SAFETENSORS_SINGLE_SHOT_BYTES - 1}`,
    options
  );
  if (!initialRes.ok) {
    return {
      ok: false,
      reason: `Safetensors 128 KiB Range failed: ${initialRes.reason}`,
      statusCode: initialRes.statusCode,
    };
  }
  if (initialRes.bytes.byteLength < 8) {
    return {
      ok: false,
      reason: `Truncated safetensors prefix (${initialRes.bytes.byteLength} bytes < 8)`,
    };
  }

  let headerLen: number;
  try {
    headerLen = parseSafetensorsHeaderLength(initialRes.bytes.subarray(0, 8));
  } catch (err: unknown) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : "Invalid safetensors header length",
    };
  }

  let headerPayload: Uint8Array;
  const availableHeaderBytes = initialRes.bytes.byteLength - 8;

  if (availableHeaderBytes >= headerLen) {
    // Fast path: full JSON header already fit inside the single-shot 128 KiB probe!
    headerPayload = initialRes.bytes.subarray(8, 8 + headerLen);
  } else {
    // Overflow path: header > 131,064 bytes; fetch only the remaining tail bytes
    const tailStart = initialRes.bytes.byteLength;
    const tailEnd = 7 + headerLen;
    const tailRes = await fetchRangeWithRedirects(
      url,
      `bytes=${tailStart}-${tailEnd}`,
      options
    );
    if (!tailRes.ok) {
      return {
        ok: false,
        reason: `Header overflow Range (${tailStart}-${tailEnd}) failed: ${tailRes.reason}`,
        statusCode: tailRes.statusCode,
      };
    }
    const combined = new Uint8Array(availableHeaderBytes + tailRes.bytes.byteLength);
    combined.set(initialRes.bytes.subarray(8), 0);
    combined.set(tailRes.bytes, availableHeaderBytes);
    if (combined.byteLength < headerLen) {
      return {
        ok: false,
        reason: `Truncated safetensors header (${combined.byteLength} < ${headerLen} bytes)`,
      };
    }
    headerPayload = combined.subarray(0, headerLen);
  }

  try {
    const jsonText = new TextDecoder("utf-8").decode(headerPayload);
    return {
      ok: true,
      header: parseSafetensorsHeaderJson(jsonText, options?.shardFilename),
    };
  } catch (err: unknown) {
    return {
      ok: false,
      reason:
        err instanceof Error
          ? `Invalid safetensors JSON: ${err.message}`
          : "Invalid safetensors JSON",
    };
  }
}

/**
 * Fetches and parses a `.safetensors` binary header via two HTTP `Range` requests:
 * 1. `Range: bytes=0-7` -> little-endian uint64 header length `N`
 * 2. `Range: bytes=8-${7 + N}` -> UTF-8 JSON tensor manifest
 */
export async function fetchSafetensorsHeader(
  url: string,
  options?: {
    readonly fetchFn?: typeof fetch;
    readonly headers?: Record<string, string>;
    readonly shardFilename?: string;
    readonly timeoutMs?: number;
  }
): Promise<ParsedSafetensorsHeader | null> {
  const result = await fetchSafetensorsHeaderDetailed(url, options);
  return result.ok ? result.header : null;
}

// ============================================================================
// GGUF BINARY HEADER PARSER (v2 / v3)
// ============================================================================

interface GgmlTypeSpec {
  readonly name: string;
  readonly blockElements: number;
  readonly blockBytes: number;
}

/**
 * Exact GGML tensor quantization block layouts from `ggml.h`.
 */
const GGML_TYPE_SPECS: Readonly<Record<number, GgmlTypeSpec>> = {
  0: { name: "F32", blockElements: 1, blockBytes: 4 },
  1: { name: "F16", blockElements: 1, blockBytes: 2 },
  2: { name: "Q4_0", blockElements: 32, blockBytes: 18 },
  3: { name: "Q4_1", blockElements: 32, blockBytes: 20 },
  6: { name: "Q5_0", blockElements: 32, blockBytes: 22 },
  7: { name: "Q5_1", blockElements: 32, blockBytes: 24 },
  8: { name: "Q8_0", blockElements: 32, blockBytes: 34 },
  9: { name: "Q8_1", blockElements: 32, blockBytes: 36 },
  10: { name: "Q2_K", blockElements: 256, blockBytes: 84 },
  11: { name: "Q3_K", blockElements: 256, blockBytes: 110 },
  12: { name: "Q4_K", blockElements: 256, blockBytes: 144 },
  13: { name: "Q5_K", blockElements: 256, blockBytes: 176 },
  14: { name: "Q6_K", blockElements: 256, blockBytes: 210 },
  15: { name: "Q8_K", blockElements: 256, blockBytes: 292 },
  16: { name: "IQ2_XXS", blockElements: 256, blockBytes: 66 },
  17: { name: "IQ2_XS", blockElements: 256, blockBytes: 74 },
  18: { name: "IQ3_XXS", blockElements: 256, blockBytes: 98 },
  19: { name: "IQ1_S", blockElements: 256, blockBytes: 50 },
  20: { name: "IQ4_NL", blockElements: 32, blockBytes: 18 },
  21: { name: "IQ3_S", blockElements: 256, blockBytes: 110 },
  22: { name: "IQ2_S", blockElements: 256, blockBytes: 82 },
  23: { name: "IQ4_XS", blockElements: 256, blockBytes: 136 },
  24: { name: "I8", blockElements: 1, blockBytes: 1 },
  25: { name: "I16", blockElements: 1, blockBytes: 2 },
  26: { name: "I32", blockElements: 1, blockBytes: 4 },
  27: { name: "I64", blockElements: 1, blockBytes: 8 },
  28: { name: "F64", blockElements: 1, blockBytes: 8 },
  29: { name: "IQ1_M", blockElements: 256, blockBytes: 56 },
  30: { name: "BF16", blockElements: 1, blockBytes: 2 },
  34: { name: "TQ1_0", blockElements: 256, blockBytes: 54 },
  35: { name: "TQ2_0", blockElements: 256, blockBytes: 66 },
  39: { name: "MXFP4", blockElements: 32, blockBytes: 17 },
};

export function computeGgmlTensorBytes(
  dims: readonly number[],
  ggmlTypeId: number
): { readonly typeName: string; readonly paramCount: number; readonly bytes: number } {
  const spec = GGML_TYPE_SPECS[ggmlTypeId] ?? {
    name: `GGML_TYPE_${ggmlTypeId}`,
    blockElements: 1,
    blockBytes: 2,
  };
  const paramCount =
    dims.length === 0 ? 1 : dims.reduce((acc, d) => acc * d, 1);
  const blocks = Math.ceil(paramCount / spec.blockElements);
  return {
    typeName: spec.name,
    paramCount,
    bytes: blocks * spec.blockBytes,
  };
}

class GgufReader {
  private readonly view: DataView;
  private readonly bytes: Uint8Array;
  private readonly decoder = new TextDecoder("utf-8");
  public offset = 0;

  constructor(buffer: Uint8Array) {
    this.bytes = buffer;
    this.view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  }

  private ensure(n: number): void {
    if (this.offset + n > this.bytes.byteLength) {
      throw new RangeError("GGUF_BUFFER_TRUNCATED");
    }
  }

  readUint8(): number {
    this.ensure(1);
    const v = this.view.getUint8(this.offset);
    this.offset += 1;
    return v;
  }

  readInt8(): number {
    this.ensure(1);
    const v = this.view.getInt8(this.offset);
    this.offset += 1;
    return v;
  }

  readUint16(): number {
    this.ensure(2);
    const v = this.view.getUint16(this.offset, true);
    this.offset += 2;
    return v;
  }

  readInt16(): number {
    this.ensure(2);
    const v = this.view.getInt16(this.offset, true);
    this.offset += 2;
    return v;
  }

  readUint32(): number {
    this.ensure(4);
    const v = this.view.getUint32(this.offset, true);
    this.offset += 4;
    return v;
  }

  readInt32(): number {
    this.ensure(4);
    const v = this.view.getInt32(this.offset, true);
    this.offset += 4;
    return v;
  }

  readFloat32(): number {
    this.ensure(4);
    const v = this.view.getFloat32(this.offset, true);
    this.offset += 4;
    return v;
  }

  readUint64(): number {
    this.ensure(8);
    const v = this.view.getBigUint64(this.offset, true);
    this.offset += 8;
    return Number(v);
  }

  readInt64(): number {
    this.ensure(8);
    const v = this.view.getBigInt64(this.offset, true);
    this.offset += 8;
    return Number(v);
  }

  readFloat64(): number {
    this.ensure(8);
    const v = this.view.getFloat64(this.offset, true);
    this.offset += 8;
    return v;
  }

  readString(): string {
    const len = this.readUint64();
    if (len < 0 || len > 16 * 1024 * 1024) {
      throw new Error(`Invalid GGUF string length: ${len}`);
    }
    this.ensure(len);
    const str = this.decoder.decode(
      this.bytes.subarray(this.offset, this.offset + len)
    );
    this.offset += len;
    return str;
  }

  readValue(typeId: number): unknown {
    switch (typeId) {
      case 0:
        return this.readUint8();
      case 1:
        return this.readInt8();
      case 2:
        return this.readUint16();
      case 3:
        return this.readInt16();
      case 4:
        return this.readUint32();
      case 5:
        return this.readInt32();
      case 6:
        return this.readFloat32();
      case 7:
        return this.readUint8() !== 0;
      case 8:
        return this.readString();
      case 9: {
        const elemType = this.readUint32();
        const count = this.readUint64();
        // Skip storing huge tokenizer arrays in memory while still advancing the stream accurately
        const keepArray = count <= 128;
        const arr: unknown[] = [];
        for (let i = 0; i < count; i++) {
          const val = this.readValue(elemType);
          if (keepArray) arr.push(val);
        }
        return keepArray ? arr : `[Array(${count})]`;
      }
      case 10:
        return this.readUint64();
      case 11:
        return this.readInt64();
      case 12:
        return this.readFloat64();
      default:
        throw new Error(`Unsupported GGUF metadata value type: ${typeId}`);
    }
  }
}

/**
 * Parses a GGUF v2/v3 binary header (magic `GGUF`, version, tensor_count,
 * metadata KV pairs, and tensor info array with exact mixed-quant distribution).
 */
export function parseGgufHeaderBuffer(
  input: Uint8Array | ArrayBuffer,
  fileBytes: number | null = null
): ParsedGgufHeader {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const reader = new GgufReader(bytes);

  const magic0 = reader.readUint8();
  const magic1 = reader.readUint8();
  const magic2 = reader.readUint8();
  const magic3 = reader.readUint8();
  if (
    magic0 !== 0x47 || // G
    magic1 !== 0x47 || // G
    magic2 !== 0x55 || // U
    magic3 !== 0x46 // F
  ) {
    throw new Error("Invalid GGUF magic bytes (expected 'GGUF').");
  }

  const version = reader.readUint32();
  if (version < 2 || version > 3) {
    throw new Error(`Unsupported GGUF version: ${version}`);
  }

  const tensorCount = reader.readUint64();
  const metadataKvCount = reader.readUint64();

  const metadata: Record<string, unknown> = {};
  for (let i = 0; i < metadataKvCount; i++) {
    const key = reader.readString();
    const valueType = reader.readUint32();
    const val = reader.readValue(valueType);
    metadata[key] = val;
  }

  const tensors: ParsedTensorEntry[] = [];
  const distMap = new Map<
    string,
    { tensorCount: number; paramCount: number; bytes: number }
  >();
  let totalTensorBytes = 0;
  let totalParamCount = 0;

  for (let i = 0; i < tensorCount; i++) {
    const name = reader.readString();
    const nDims = reader.readUint32();
    const dims: number[] = [];
    for (let d = 0; d < nDims; d++) {
      dims.push(reader.readUint64());
    }
    const ggmlTypeId = reader.readUint32();
    reader.readUint64(); // tensor data offset

    const { typeName, paramCount, bytes: tensorBytes } = computeGgmlTensorBytes(
      dims,
      ggmlTypeId
    );

    tensors.push({
      name,
      dtype: typeName,
      shape: dims,
      byteLength: tensorBytes,
      expectedByteLength: tensorBytes,
    });

    totalTensorBytes += tensorBytes;
    totalParamCount += paramCount;

    const existing = distMap.get(typeName) ?? {
      tensorCount: 0,
      paramCount: 0,
      bytes: 0,
    };
    existing.tensorCount += 1;
    existing.paramCount += paramCount;
    existing.bytes += tensorBytes;
    distMap.set(typeName, existing);
  }

  const quantDistribution: GgufQuantDistributionEntry[] = Array.from(
    distMap.entries()
  )
    .map(([ggmlType, stats]) => ({
      ggmlType,
      tensorCount: stats.tensorCount,
      paramCount: stats.paramCount,
      bytes: stats.bytes,
    }))
    .sort((a, b) => b.bytes - a.bytes);

  const effectiveBitsPerWeight =
    totalParamCount > 0
      ? Math.round(((totalTensorBytes * 8) / totalParamCount) * 100) / 100
      : null;

  return {
    version,
    tensorCount,
    metadataKvCount,
    metadata,
    tensors,
    totalTensorBytes,
    totalParamCount,
    fileBytes,
    quantDistribution,
    effectiveBitsPerWeight,
  };
}

/**
 * Fetches and parses a remote `.gguf` header using progressive HTTP `Range` requests
 * (64 KiB -> 512 KiB -> 4 MiB) with explicit redirect handling and structured diagnostics.
 */
export async function fetchGgufHeaderDetailed(
  url: string,
  options?: {
    readonly fileBytes?: number | null;
    readonly fetchFn?: typeof fetch;
    readonly headers?: Record<string, string>;
    readonly timeoutMs?: number;
  }
): Promise<BinaryHeaderFetchResult<ParsedGgufHeader>> {
  const probeSizes = [65_536, 524_288, 4_194_304];
  let lastReason = "GGUF header exceeded 4 MiB probe ceiling";
  let lastStatusCode: number | undefined;

  for (const probeEnd of probeSizes) {
    const rangeRes = await fetchRangeWithRedirects(
      url,
      `bytes=0-${probeEnd - 1}`,
      {
        fetchFn: options?.fetchFn,
        headers: options?.headers,
        timeoutMs: options?.timeoutMs ?? 8_000,
      }
    );
    if (!rangeRes.ok) {
      return {
        ok: false,
        reason: `GGUF Range failed: ${rangeRes.reason}`,
        statusCode: rangeRes.statusCode,
      };
    }

    try {
      const parsed = parseGgufHeaderBuffer(rangeRes.bytes, options?.fileBytes ?? null);
      return { ok: true, header: parsed };
    } catch (err: unknown) {
      if (err instanceof RangeError && err.message === "GGUF_BUFFER_TRUNCATED") {
        lastReason = `GGUF header larger than ${Math.round(probeEnd / 1024)} KiB probe window`;
        lastStatusCode = rangeRes.status;
        continue;
      }
      return {
        ok: false,
        reason: err instanceof Error ? err.message : "Failed to parse GGUF binary header",
        statusCode: rangeRes.status,
      };
    }
  }

  return { ok: false, reason: lastReason, statusCode: lastStatusCode };
}

/**
 * Fetches and parses a remote `.gguf` header using progressive HTTP `Range` requests
 * (64 KiB -> 512 KiB -> 4 MiB) without downloading gigabytes of weights.
 */
export async function fetchGgufHeader(
  url: string,
  options?: {
    readonly fileBytes?: number | null;
    readonly fetchFn?: typeof fetch;
    readonly headers?: Record<string, string>;
    readonly timeoutMs?: number;
  }
): Promise<ParsedGgufHeader | null> {
  const res = await fetchGgufHeaderDetailed(url, options);
  return res.ok ? res.header : null;
}

// ============================================================================
// STRUCTURAL WEIGHT BUCKETING (Backbone vs Offloadable Tables vs Optional Modules)
// ============================================================================

const OFFLOADABLE_TABLE_TENSOR_REGEX =
  /(?:^|[._/-])(engram|ngram|n_gram|lookup_table|engram_table|engram_embed|hash_table|hash_embed)(?:$|[._/-])/i;

const OPTIONAL_MODULE_TENSOR_REGEX =
  /(?:^|[._/-])(visual|vision_tower|vision_model|vision_encoder|audio_tower|audio_encoder|speech_encoder|mm_projector|multi_modal_projector|mtp|medusa|eagle|draft|speculative)(?:$|[._/-])/i;

export type TensorBucketKind = "backbone" | "offloadable-table" | "optional-module";

export function classifyTensorBucket(
  tensorName: string,
  shardFilename?: string
): TensorBucketKind {
  if (
    OFFLOADABLE_TABLE_TENSOR_REGEX.test(tensorName) ||
    (shardFilename && OFFLOADABLE_TABLE_TENSOR_REGEX.test(shardFilename))
  ) {
    return "offloadable-table";
  }
  if (
    OPTIONAL_MODULE_TENSOR_REGEX.test(tensorName) ||
    (shardFilename && OPTIONAL_MODULE_TENSOR_REGEX.test(shardFilename))
  ) {
    return "optional-module";
  }
  return "backbone";
}

/**
 * Buckets an array of measured tensors (from `.safetensors` or `.gguf` headers)
 * into:
 * 1. `residentBackboneBytes` (attention, SSM/DeltaNet, MoE experts, embeddings, lm_head)
 * 2. `offloadableTableBytes` (N-gram / Engram lookup tables offloadable to Host RAM / NVMe SSD)
 * 3. `optionalModuleBytes` (vision/audio encoders, MTP speculative drafters)
 */
export function bucketTensorsByStructure(
  tensors: readonly ParsedTensorEntry[],
  source: StructuralWeightBuckets["source"] = "safetensors-header",
  extraOptionalBytes: number = 0
): StructuralWeightBuckets {
  let residentBackboneBytes = 0;
  let offloadableTableBytes = 0;
  let optionalModuleBytes = Math.max(0, extraOptionalBytes);
  let backboneTensorCount = 0;
  let offloadableTensorCount = 0;
  let optionalTensorCount = 0;

  const offloadableLabelSet = new Set<string>();
  const optionalLabelSet = new Set<string>();

  for (const t of tensors) {
    const kind = classifyTensorBucket(t.name, t.shardFilename);
    if (kind === "offloadable-table") {
      offloadableTableBytes += t.byteLength;
      offloadableTensorCount += 1;
      if (/engram/i.test(t.name)) offloadableLabelSet.add("Engram lookup table");
      else offloadableLabelSet.add("N-gram / hash lookup table");
    } else if (kind === "optional-module") {
      optionalModuleBytes += t.byteLength;
      optionalTensorCount += 1;
      if (/mtp|medusa|eagle|draft|speculative/i.test(t.name)) {
        optionalLabelSet.add("MTP / speculative drafter");
      } else if (/audio|speech/i.test(t.name)) {
        optionalLabelSet.add("Audio encoder");
      } else {
        optionalLabelSet.add("Vision encoder / projector");
      }
    } else {
      residentBackboneBytes += t.byteLength;
      backboneTensorCount += 1;
    }
  }

  if (extraOptionalBytes > 0 && optionalLabelSet.size === 0) {
    optionalLabelSet.add("Auxiliary MTP / draft shard");
  }

  const totalPrimaryMeasuredBytes = residentBackboneBytes + offloadableTableBytes;
  const totalMeasuredBytes = totalPrimaryMeasuredBytes + optionalModuleBytes;

  return {
    residentBackboneBytes,
    offloadableTableBytes,
    optionalModuleBytes,
    totalPrimaryMeasuredBytes,
    totalMeasuredBytes,
    backboneTensorCount,
    offloadableTensorCount,
    optionalTensorCount,
    offloadableLabels: Array.from(offloadableLabelSet),
    optionalLabels: Array.from(optionalLabelSet),
    source,
  };
}

/**
 * Fallback structural bucketing from verified config + sibling file blobs when full binary
 * tensor headers were not fetched (e.g., offline unit fixtures or rate-limited repos).
 * Preserves exact invariant: `residentBackboneBytes + offloadableTableBytes === primaryWeightBytes`.
 */
export function deriveStructuralBucketsFromMetadata(params: {
  readonly primaryWeightBytes: number | null;
  readonly auxiliaryWeightBytes: number;
  readonly config: Record<string, unknown> | null;
  readonly siblingFiles?: readonly { readonly rfilename: string; readonly size?: number }[];
  readonly nativeBytesPerParam?: number;
}): StructuralWeightBuckets {
  const {
    primaryWeightBytes,
    auxiliaryWeightBytes,
    config,
    siblingFiles = [],
    nativeBytesPerParam = 2,
  } = params;

  if (primaryWeightBytes === null || primaryWeightBytes <= 0) {
    return {
      residentBackboneBytes: 0,
      offloadableTableBytes: 0,
      optionalModuleBytes: Math.max(0, auxiliaryWeightBytes),
      totalPrimaryMeasuredBytes: 0,
      totalMeasuredBytes: Math.max(0, auxiliaryWeightBytes),
      backboneTensorCount: 0,
      offloadableTensorCount: 0,
      optionalTensorCount: 0,
      offloadableLabels: [],
      optionalLabels: auxiliaryWeightBytes > 0 ? ["Auxiliary MTP / draft shard"] : [],
      source: "none",
    };
  }

  // Check if any sibling shard itself is explicitly an engram/ngram table file
  let shardOffloadableBytes = 0;
  for (const s of siblingFiles) {
    if (
      typeof s.size === "number" &&
      s.size > 0 &&
      s.rfilename.toLowerCase().endsWith(".safetensors") &&
      OFFLOADABLE_TABLE_TENSOR_REGEX.test(s.rfilename)
    ) {
      shardOffloadableBytes += s.size;
    }
  }

  // Check config.json for explicit Engram / N-gram table specification (e.g., Qwen4 Layer-2 20.5B Engram table)
  let configOffloadableBytes = 0;
  const offloadableLabels: string[] = [];

  if (shardOffloadableBytes > 0) {
    configOffloadableBytes = Math.min(primaryWeightBytes, shardOffloadableBytes);
    offloadableLabels.push("Engram / N-gram table shard");
  } else if (config) {
    // Prefer nested `text_config` / `language_config` for multimodal VLMs before top-level keys
    const txt =
      (config.text_config as Record<string, unknown> | undefined) ??
      (config.language_config as Record<string, unknown> | undefined) ??
      config;
    const engramCfg = (txt.engram_config ?? config.engram_config) as
      | Record<string, unknown>
      | undefined;

    const explicitBytes =
      typeof engramCfg?.table_bytes === "number"
        ? engramCfg.table_bytes
        : typeof txt.engram_table_bytes === "number"
          ? txt.engram_table_bytes
          : typeof config.engram_table_bytes === "number"
            ? config.engram_table_bytes
            : null;

    const explicitParams =
      typeof engramCfg?.num_parameters === "number"
        ? engramCfg.num_parameters
        : typeof txt.engram_num_parameters === "number"
          ? txt.engram_num_parameters
          : typeof config.engram_num_parameters === "number"
            ? config.engram_num_parameters
            : typeof engramCfg?.vocab_size === "number" &&
                typeof engramCfg?.embedding_dim === "number"
              ? engramCfg.vocab_size *
                engramCfg.embedding_dim *
                (typeof engramCfg.num_tables === "number" ? engramCfg.num_tables : 1)
              : typeof txt.ngram_vocab_size === "number" &&
                  typeof txt.ngram_embed_dim === "number"
                ? txt.ngram_vocab_size * txt.ngram_embed_dim
                : typeof config.ngram_vocab_size === "number" &&
                    typeof config.ngram_embed_dim === "number"
                  ? config.ngram_vocab_size * config.ngram_embed_dim
                  : null;

    if (explicitBytes !== null && explicitBytes > 0) {
      configOffloadableBytes = Math.min(primaryWeightBytes, Math.round(explicitBytes));
      offloadableLabels.push("Engram lookup table");
    } else if (explicitParams !== null && explicitParams > 0) {
      configOffloadableBytes = Math.min(
        primaryWeightBytes,
        Math.round(explicitParams * nativeBytesPerParam)
      );
      offloadableLabels.push("Engram / N-gram lookup table");
    }
  }

  const residentBackboneBytes = Math.max(
    0,
    primaryWeightBytes - configOffloadableBytes
  );

  return {
    residentBackboneBytes,
    offloadableTableBytes: configOffloadableBytes,
    optionalModuleBytes: Math.max(0, auxiliaryWeightBytes),
    totalPrimaryMeasuredBytes: primaryWeightBytes,
    totalMeasuredBytes: primaryWeightBytes + Math.max(0, auxiliaryWeightBytes),
    backboneTensorCount: 0,
    offloadableTensorCount: configOffloadableBytes > 0 ? 1 : 0,
    optionalTensorCount: auxiliaryWeightBytes > 0 ? 1 : 0,
    offloadableLabels,
    optionalLabels: auxiliaryWeightBytes > 0 ? ["Auxiliary MTP / draft shard"] : [],
    source: configOffloadableBytes > 0 ? "config-derived" : "sibling-blobs",
  };
}
