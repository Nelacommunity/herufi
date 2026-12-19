/** Scan steps (client-safe; the logic lives in src/lib/scan.ts). */
export const SCAN_EVENTS = ["packed", "loaded", "arrived", "out_for_delivery", "delivered", "collected"] as const;
export type ScanEvent = (typeof SCAN_EVENTS)[number];

export const SCAN_LABEL: Record<ScanEvent, string> = {
  packed: "Packed (China warehouse)",
  loaded: "Loaded: left China",
  arrived: "Arrived in Tanzania",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered to customer",
  collected: "Collected by customer",
};

