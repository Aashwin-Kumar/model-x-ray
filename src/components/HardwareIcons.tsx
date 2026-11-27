import type { SVGProps } from "react";

export type HardwareIconName =
  | "cpu-processor"
  | "apple-silicon"
  | "iphone-device"
  | "motherboard"
  | "ram-module"
  | "graphics-card"
  | "solid-state-drive"
  | "cooling-fan"
  | "integrated-circuit"
  | "pc-case"
  | "battery-cell"
  | "microchip-circuit"
  | "ethernet-port"
  | "network-card"
  | "server-rack";

export interface HardwareIconProps extends SVGProps<SVGSVGElement> {
  readonly className?: string;
}

/**
 * 1. CPU Processor (Row 1, Col 1)
 * Solid rounded-square CPU package, recessed die ring, inner heatspreader core + corner mark, 4 pins per side.
 */
export function CpuProcessorIcon({
  className = "h-6 w-6",
  ...props
}: HardwareIconProps) {
  const pins = [21, 28.3, 35.7, 43];
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
      {...props}
    >
      {/* 4 pins on each of 4 sides */}
      {pins.map((p) => (
        <g key={p} fill="currentColor">
          <rect x={p - 1.5} y="6" width="3" height="6.5" rx="1.5" />
          <rect x={p - 1.5} y="51.5" width="3" height="6.5" rx="1.5" />
          <rect x="6" y={p - 1.5} width="6.5" height="3" rx="1.5" />
          <rect x="51.5" y={p - 1.5} width="6.5" height="3" rx="1.5" />
        </g>
      ))}
      {/* Outer solid package with transparent inner channel cutout */}
      <path
        fill="currentColor"
        fillRule="evenodd"
        clipRule="evenodd"
        d="M20 14h24a6 6 0 0 1 6 6v24a6 6 0 0 1-6 6H20a6 6 0 0 1-6-6V20a6 6 0 0 1 6-6Zm1.5 4.5a3 3 0 0 0-3 3v21a3 3 0 0 0 3 3h21a3 3 0 0 0 3-3v-21a3 3 0 0 0-3-3h-21Z"
      />
      {/* Solid inner silicon heatspreader with corner index dot cutout */}
      <path
        fill="currentColor"
        fillRule="evenodd"
        clipRule="evenodd"
        d="M23.5 21.5h17a2 2 0 0 1 2 2v17a2 2 0 0 1-2 2h-17a2 2 0 0 1-2-2v-17a2 2 0 0 1 2-2Zm2.5 3a1.4 1.4 0 1 0 0 2.8 1.4 1.4 0 0 0 0-2.8Z"
      />
    </svg>
  );
}

/**
 * 2. Apple Silicon Chip (Uploaded Image 2)
 * Rounded-square SoC frame, 8 rounded-cap pins per side, 11 fine inner bus ticks per side,
 * inner rounded-square silicon die border, and crisp Apple silhouette centered inside.
 */
export function AppleSiliconChipIcon({
  className = "h-6 w-6",
  ...props
}: HardwareIconProps) {
  const outerPins = [17.3, 21.5, 25.7, 29.9, 34.1, 38.3, 42.5, 46.7];
  const innerTicks = [
    20, 22.4, 24.8, 27.2, 29.6, 32, 34.4, 36.8, 39.2, 41.6, 44,
  ];

  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
      {...props}
    >
      {/* 8 rounded-cap outer pins on all 4 sides */}
      {outerPins.map((p) => (
        <g key={p} fill="currentColor">
          <path d={`M${p - 1.35} 12V8.8a1.35 1.35 0 0 1 2.7 0V12h-2.7Z`} />
          <path d={`M${p - 1.35} 52v3.2a1.35 1.35 0 0 0 2.7 0V52h-2.7Z`} />
          <path d={`M12 ${p - 1.35}H8.8a1.35 1.35 0 0 0 0 2.7H12v-2.7Z`} />
          <path d={`M52 ${p - 1.35}h3.2a1.35 1.35 0 0 1 0 2.7H52v-2.7Z`} />
        </g>
      ))}

      {/* Outer chip package border */}
      <rect
        x="12"
        y="12"
        width="40"
        height="40"
        rx="5.2"
        stroke="currentColor"
        strokeWidth="2.2"
      />

      {/* 11 inner parallel bus ticks along top, bottom, left, right */}
      <g stroke="currentColor" strokeWidth="1.25" strokeLinecap="round">
        {innerTicks.map((t) => (
          <g key={t}>
            <line x1={t} y1="15.3" x2={t} y2="18.7" />
            <line x1={t} y1="45.3" x2={t} y2="48.7" />
            <line x1="15.3" y1={t} x2="18.7" y2={t} />
            <line x1="45.3" y1={t} x2="48.7" y2={t} />
          </g>
        ))}
      </g>

      {/* Inner rounded-square silicon die border */}
      <rect
        x="21.2"
        y="21.2"
        width="21.6"
        height="21.6"
        rx="2.8"
        stroke="currentColor"
        strokeWidth="1.9"
      />

      {/* Crisp Apple emblem centered inside silicon die */}
      <path
        fill="currentColor"
        d="M34.35 26.85c.65-.78 1.08-1.85.96-2.93-.93.04-2.07.62-2.73 1.4-.59.68-1.11 1.77-.97 2.82 1.04.08 2.1-.52 2.74-1.29ZM36.9 33.15c-.02-1.92 1.57-2.85 1.64-2.9-.9-1.31-2.29-1.49-2.78-1.51-1.18-.12-2.31.7-2.91.7-.6 0-1.52-.68-2.5-.66-1.29.02-2.48.75-3.14 1.91-1.34 2.33-.34 5.78.96 7.67.64.93 1.4 1.96 2.4 1.92.96-.04 1.33-.62 2.49-.62 1.16 0 1.49.62 2.5.6 1.04-.02 1.69-.94 2.32-1.87.74-1.07 1.04-2.11 1.06-2.17-.02-.01-2.02-.78-2.04-3.07Z"
      />
    </svg>
  );
}

/**
 * 3. Graphics Card (Row 1, Col 4)
 * Left dual-slot PCIe I/O bracket, shroud with horizontal cooling fin cutouts on left,
 * circular 6-blade fan cutout on right, and bottom PCIe x16 edge connector.
 */
export function GraphicsCardIcon({
  className = "h-6 w-6",
  ...props
}: HardwareIconProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
      {...props}
    >
      {/* Left PCIe I/O Bracket */}
      <path
        d="M5.5 14.5h4.5a1.5 1.5 0 0 1 1.5 1.5v32a1.5 1.5 0 0 1-1.5 1.5H8.5v-32H5.5v-3Z"
        fill="currentColor"
      />
      {/* Main Shroud Body with Vent Slots & Fan Cutout */}
      <path
        fill="currentColor"
        fillRule="evenodd"
        clipRule="evenodd"
        d="M13.5 18.5h39a5.5 5.5 0 0 1 5.5 5.5v14a5.5 5.5 0 0 1-5.5 5.5h-39V18.5Zm4.5 5.5h13v2.4H18V24Zm0 5.8h11v2.4H18v-2.4Zm0 5.8h13V38H18v-2.4Zm26-13.1a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17Z"
      />
      {/* 6-Blade GPU Cooling Fan Impeller inside Right Cutout */}
      <circle cx="44" cy="31" r="2.2" fill="currentColor" />
      <g stroke="currentColor" strokeWidth="2.1" strokeLinecap="round">
        <path d="M44 28.8 45.2 24" />
        <path d="M46 29.9 50.3 27.6" />
        <path d="M46 32.2 49.4 35.6" />
        <path d="M44 33.2 42.8 38" />
        <path d="M42 32.1 37.7 34.4" />
        <path d="M42 29.8 38.6 26.4" />
      </g>
      {/* Bottom PCIe Connector Strip with Pin Notches */}
      <path
        fill="currentColor"
        fillRule="evenodd"
        clipRule="evenodd"
        d="M17 45.2h23v4.3a1 1 0 0 1-1 1H18a1 1 0 0 1-1-1v-4.3Zm4.2 1.1v2.8h1.5v-2.8h-1.5Zm4.2 0v2.8h1.5v-2.8h-1.5Zm5.5 0v2.8h1.5v-2.8h-1.5Zm4.2 0v2.8h1.5v-2.8h-1.5Z"
      />
    </svg>
  );
}

/**
 * 4. Server Rack (Row 3, Col 7)
 * 3-bay datacenter server rack enclosure with 3 blade units, vent slots, LED dots, and rack feet.
 */
export function ServerRackIcon({
  className = "h-6 w-6",
  ...props
}: HardwareIconProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
      {...props}
    >
      {/* Outer Rack Cabinet + Feet + 3 Blade Cutouts */}
      <path
        fill="currentColor"
        fillRule="evenodd"
        clipRule="evenodd"
        d="M16 9h32a4 4 0 0 1 4 4v37a4 4 0 0 1-4 4h-2v3.5a1.5 1.5 0 0 1-1.5 1.5h-4a1.5 1.5 0 0 1-1.5-1.5V54H25v3.5a1.5 1.5 0 0 1-1.5 1.5h-4a1.5 1.5 0 0 1-1.5-1.5V54h-2a4 4 0 0 1-4-4V13a4 4 0 0 1 4-4Zm1.5 5.5a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h29a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2h-29Zm0 13a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h29a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2h-29Zm0 13a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h29a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2h-29Z"
      />
      {/* Blade Details: Vent Bars & Status LEDs */}
      {[19.5, 32.5, 45.5].map((cy) => (
        <g key={cy} fill="currentColor">
          <rect x="19" y={cy - 1.2} width="14" height="2.4" rx="1.2" />
          <circle cx="40.5" cy={cy} r="1.5" />
          <circle cx="45" cy={cy} r="1.5" />
        </g>
      ))}
    </svg>
  );
}

/**
 * 5. RAM Module (Row 1, Col 3)
 * Notched horizontal DIMM stick with 4 DRAM IC cutouts and bottom gold-finger edge pins.
 */
export function RamModuleIcon({
  className = "h-6 w-6",
  ...props
}: HardwareIconProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <path
        fill="currentColor"
        fillRule="evenodd"
        clipRule="evenodd"
        d="M8 20h48a2 2 0 0 1 2 2v4.2a2.6 2.6 0 0 0 0 5.2V37a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2v-5.6a2.6 2.6 0 0 0 0-5.2V22a2 2 0 0 1 2-2Zm5.5 4.5v9h6.2v-9h-6.2Zm10.4 0v9h6.2v-9h-6.2Zm10.4 0v9h6.2v-9h-6.2Zm10.4 0v9h6.2v-9h-6.2Z"
      />
      {/* Bottom Gold-Finger Contact Strip with Key Notch */}
      <path
        fill="currentColor"
        d="M10 40.5h18v3.5a1 1 0 0 1-1 1H11a1 1 0 0 1-1-1v-3.5Zm22 0h22v3.5a1 1 0 0 1-1 1H33a1 1 0 0 1-1-1v-3.5Z"
      />
    </svg>
  );
}

/**
 * 6. Solid State Drive (Row 1, Col 7)
 * 2.5" SSD enclosure with 4 corner screw cutouts, inner badge cutout, and bold SSD lettering.
 */
export function SolidStateDriveIcon({
  className = "h-6 w-6",
  ...props
}: HardwareIconProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <path
        fill="currentColor"
        fillRule="evenodd"
        clipRule="evenodd"
        d="M16 8h32a5 5 0 0 1 5 5v38a5 5 0 0 1-5 5H16a5 5 0 0 1-5-5V13a5 5 0 0 1 5-5Zm.5 4.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6Zm31 0a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6ZM20 18.5a3 3 0 0 0-3 3v20a3 3 0 0 0 3 3h24a3 3 0 0 0 3-3v-20a3 3 0 0 0-3-3H20ZM16.5 48.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6Zm31 0a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6ZM23 51h18v3H23v-3Z"
      />
      <text
        x="32"
        y="34.2"
        textAnchor="middle"
        fill="currentColor"
        fontSize="10.5"
        fontWeight="700"
        fontFamily="ui-sans-serif, system-ui, sans-serif"
        letterSpacing="0.5"
      >
        SSD
      </text>
    </svg>
  );
}

/**
 * 7. Microchip Circuit (Row 3, Col 3)
 * Multi-pin SoC / APU die with internal circuit traces radiating from a central core node.
 */
export function MicrochipCircuitIcon({
  className = "h-6 w-6",
  ...props
}: HardwareIconProps) {
  const pins = [19, 25.5, 32, 38.5, 45];
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
      {...props}
    >
      {pins.map((p) => (
        <g key={p} fill="currentColor">
          <rect x={p - 1.2} y="6.5" width="2.4" height="5.5" rx="1.2" />
          <rect x={p - 1.2} y="52" width="2.4" height="5.5" rx="1.2" />
          <rect x="6.5" y={p - 1.2} width="5.5" height="2.4" rx="1.2" />
          <rect x="52" y={p - 1.2} width="5.5" height="2.4" rx="1.2" />
        </g>
      ))}
      <path
        fill="currentColor"
        fillRule="evenodd"
        clipRule="evenodd"
        d="M18 14h28a4 4 0 0 1 4 4v28a4 4 0 0 1-4 4H18a4 4 0 0 1-4-4V18a4 4 0 0 1 4-4Zm8 12a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2H26Zm-5-6a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2Zm22 0a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2ZM21 40.8a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2Zm22 0a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2Z"
      />
      <rect x="27.5" y="27.5" width="9" height="9" rx="1.2" fill="currentColor" />
    </svg>
  );
}

/**
 * 8. Integrated Circuit (Row 2, Col 7)
 * Horizontal DIP IC package with left orientation notch and 6 pins along top & bottom.
 */
export function IntegratedCircuitIcon({
  className = "h-6 w-6",
  ...props
}: HardwareIconProps) {
  const pins = [15, 21.8, 28.6, 35.4, 42.2, 49];
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
      {...props}
    >
      {pins.map((x) => (
        <g key={x} fill="currentColor">
          <rect x={x - 1.6} y="11" width="3.2" height="7" rx="1.5" />
          <rect x={x - 1.6} y="46" width="3.2" height="7" rx="1.5" />
        </g>
      ))}
      <path
        fill="currentColor"
        d="M12 19h40a3 3 0 0 1 3 3v6.2a3.8 3.8 0 0 0 0 7.6V42a3 3 0 0 1-3 3H12a3 3 0 0 1-3-3v-6.2a3.8 3.8 0 0 0 0-7.6V22a3 3 0 0 1 3-3Z"
      />
    </svg>
  );
}

/**
 * 9. Cooling Fan (Row 2, Col 6)
 * Square radiator/chassis fan housing with 4 corner screw cutouts and 5 curved impeller blades.
 */
export function CoolingFanIcon({
  className = "h-6 w-6",
  ...props
}: HardwareIconProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <path
        fill="currentColor"
        fillRule="evenodd"
        clipRule="evenodd"
        d="M14 10h36a4 4 0 0 1 4 4v36a4 4 0 0 1-4 4H14a4 4 0 0 1-4-4V14a4 4 0 0 1 4-4Zm1 3.5a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6Zm34 0a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6ZM32 15a17 17 0 1 0 0 34 17 17 0 0 0 0-34ZM15 46.9a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6Zm34 0a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6Z"
      />
      <circle cx="32" cy="32" r="4.2" fill="currentColor" />
      <g fill="currentColor">
        <path d="M32 26.5c-1.5-4.5.8-8.2 4.5-8.5 2.4-.2 3.8 2 2.2 5.4-1.4 2.9-4.2 3.8-6.7 3.1Z" />
        <path d="M37.2 30.3c4.3-1.4 7.8.8 8.1 4.5.2 2.4-2 3.8-5.4 2.2-2.8-1.3-3.5-4.2-2.7-6.7Z" />
        <path d="M35.2 36.4c2.6 3.7 1.4 7.7-2 9.1-2.2.9-4.1-.8-3.5-4.5.5-3.1 3-4.6 5.5-4.6Z" />
        <path d="M28.8 36.4c-3.7 2.6-7.7 1.4-9.1-2-.9-2.2.8-4.1 4.5-3.5 3.1.5 4.6 3 4.6 5.5Z" />
        <path d="M26.8 30.3c-2.6-3.7-1.4-7.7 2-9.1 2.2-.9 4.1.8 3.5 4.5-.5 3.1-3 4.6-5.5 4.6Z" />
      </g>
    </svg>
  );
}

/**
 * 10. Motherboard (Row 1, Col 2)
 * Square PCB layout with CPU socket cutout, VRM blocks, vertical DIMM slots, and PCIe lanes.
 */
export function MotherboardIcon({
  className = "h-6 w-6",
  ...props
}: HardwareIconProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <path
        fill="currentColor"
        fillRule="evenodd"
        clipRule="evenodd"
        d="M13 10h38a3 3 0 0 1 3 3v38a3 3 0 0 1-3 3H13a3 3 0 0 1-3-3V13a3 3 0 0 1 3-3Zm2 5v12h5V15h-5Zm9 3h12v12H24V18Zm17-3v18h2.5V15H41Zm5 0v18h2.5V15H46ZM21 37h26v2.8H21V37Zm0 6h20v2.8H21V43Zm25 1.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z"
      />
      <rect x="27" y="21" width="6" height="6" fill="currentColor" />
    </svg>
  );
}

/**
 * 11. PC Case (Row 3, Col 1)
 * 3D-angled desktop tower with side glass window panel + front bezel with drive bays & power LED.
 */
export function PcCaseIcon({
  className = "h-6 w-6",
  ...props
}: HardwareIconProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
      {...props}
    >
      {/* Left Angled Side Panel with Window */}
      <path
        fill="currentColor"
        fillRule="evenodd"
        clipRule="evenodd"
        d="M11 16.5 31 11v41l-20-3.5v-32Zm4 4.2v21.5l12 1.8V18l-12 2.7Z"
      />
      {/* Front Bezel Panel */}
      <path
        fill="currentColor"
        fillRule="evenodd"
        clipRule="evenodd"
        d="M34 11h17a3 3 0 0 1 3 3v35a3 3 0 0 1-3 3h-2v2.5a1.5 1.5 0 0 1-3 0V52H34V11Zm4 5.5h11v2.6H38v-2.6Zm0 5h11v2.6H38v-2.6Zm8.5 22a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z"
      />
    </svg>
  );
}

/**
 * 12. Battery Cell (Row 3, Col 2)
 * Mobile / On-Device battery silhouette with positive terminal cap and charge bar cutout.
 */
export function BatteryCellIcon({
  className = "h-6 w-6",
  ...props
}: HardwareIconProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <path
        fill="currentColor"
        fillRule="evenodd"
        clipRule="evenodd"
        d="M12 19h36a4 4 0 0 1 4 4v4h3.5a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H52v4a4 4 0 0 1-4 4H12a4 4 0 0 1-4-4V23a4 4 0 0 1 4-4Zm3.5 5.5a1.5 1.5 0 0 0-1.5 1.5v12a1.5 1.5 0 0 0 1.5 1.5h4a1.5 1.5 0 0 0 1.5-1.5V26a1.5 1.5 0 0 0-1.5-1.5h-4Z"
      />
    </svg>
  );
}

/**
 * 13. Ethernet Port (Row 2, Col 5)
 * RJ45 network socket with contact pins + patch cable plug below (ideal for Hosted API / Network).
 */
export function EthernetPortIcon({
  className = "h-6 w-6",
  ...props
}: HardwareIconProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <path
        fill="currentColor"
        fillRule="evenodd"
        clipRule="evenodd"
        d="M16 9h32a4 4 0 0 1 4 4v18a4 4 0 0 1-4 4H16a4 4 0 0 1-4-4V13a4 4 0 0 1 4-4Zm4 5v11h4v4h16v-4h4V14H20Z"
      />
      {[24, 28, 32, 36, 40].map((x) => (
        <rect key={x} x={x - 0.9} y="15.5" width="1.8" height="4.5" fill="currentColor" />
      ))}
      <path
        fill="currentColor"
        d="M25 39h14a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-3.5v7h-7v-7H25a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2Z"
      />
    </svg>
  );
}

/**
 * 14. Network Card (Row 3, Col 6)
 * PCIe Network / Accelerator expansion card with bracket, controller IC, and PCIe pins.
 */
export function NetworkCardIcon({
  className = "h-6 w-6",
  ...props
}: HardwareIconProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <path
        fill="currentColor"
        d="M8 12h5a1.5 1.5 0 0 1 1.5 1.5V51H11V15H8v-3Z"
      />
      <path
        fill="currentColor"
        fillRule="evenodd"
        clipRule="evenodd"
        d="M16 19h36a3 3 0 0 1 3 3v20a3 3 0 0 1-3 3H16V19Zm4 5h6v5h-6v-5Zm0 8h6v5h-6v-5Zm18-6h8v8h-8v-8Z"
      />
      <path
        fill="currentColor"
        d="M21 46.5h26v4a1 1 0 0 1-1 1H22a1 1 0 0 1-1-1v-4Z"
      />
    </svg>
  );
}

/**
 * 15. iPhone Device (Uploaded Image)
 * Vertical rounded-corner iPhone bezel, top U-shaped notch lip, and bottom home-indicator bar.
 */
export function IPhoneDeviceIcon({
  className = "h-6 w-6",
  ...props
}: HardwareIconProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <rect
        x="19"
        y="7.5"
        width="26"
        height="49"
        rx="5.5"
        stroke="currentColor"
        strokeWidth="3.2"
      />
      <path
        d="M24.6 7.8v1.5a2.6 2.6 0 0 0 2.6 2.6h9.6a2.6 2.6 0 0 0 2.6-2.6V7.8"
        stroke="currentColor"
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <line
        x1="25.5"
        y1="51.2"
        x2="38.5"
        y2="51.2"
        stroke="currentColor"
        strokeWidth="2.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

