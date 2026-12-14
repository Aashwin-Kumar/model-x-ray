export {
  CANONICAL_DEVICE_PRESETS as REAL_DEVICE_PRESETS,
  CANONICAL_DEVICE_PRESETS,
  computeCanonicalOsReserveGiB,
  findCanonicalDevicePreset as findDevicePreset,
  findCanonicalDevicePreset,
  getCanonicalPresetsForPlatform as getPresetsForPlatform,
  getCanonicalPresetsForPlatform,
  getDefaultEnvironmentForPreset,
} from "@/core/sizing-engine/hardware-registry";

export type {
  CanonicalDevicePreset as RealDevicePreset,
  CanonicalDevicePreset,
  GpuArchitectureFamily,
  HardwareCapabilities,
  InferenceBackendId,
  ReserveEnvironment,
} from "@/core/sizing-engine/types";
