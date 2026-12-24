// Whether the device is a phone, which always shows the simple view (lib/modes.ts). Decided by the
// device, not the window's width: a narrow desktop window is no phone, and a phone turned on its
// side still is. A phone's pointer is a finger (coarse, no hover) and it says it is a phone, in
// the browser's hint (`navigator.userAgentData.mobile`) or in its agent string; an iPad says it is
// not, and follows the setting. A device paired through remote access starts
// simple and may switch when it is a computer (alwaysSimple; lib/modes.ts, modeOf).
import { PHONE_SHORT } from './phone';

export interface Device {
  /** The primary pointer is coarse, a finger: `(pointer: coarse)`. */
  coarse: boolean;
  /** The primary pointer can hover: `(hover: hover)`. */
  hover: boolean;
  /** `navigator.userAgentData.mobile`, where the browser has it. */
  mobile?: boolean | null;
  userAgent: string;
}

/** An agent string that names a phone; a tablet's never does, even when it says Mobile. */
export function phoneAgent(userAgent: string): boolean {
  if (/\b(iPad|Tablet)\b/.test(userAgent)) return false;
  return (
    /\b(iPhone|iPod)\b/.test(userAgent) ||
    (/\bAndroid\b/.test(userAgent) && /\bMobile\b/.test(userAgent)) ||
    /\bMobi/.test(userAgent)
  );
}

export function isPhone(device: Device): boolean {
  if (!device.coarse || device.hover) return false;
  return device.mobile === true || phoneAgent(device.userAgent);
}

/**
 * Whether the device always shows the simple view, with no switch: a phone, and a paired device that
 * is no computer. A paired computer has a mouse or a trackpad (`(pointer: fine)`) and a screen larger
 * than a phone's (its shorter side, as the phone layout's rule has it, lib/phone.ts); it starts
 * simple and switches by a choice of its own (lib/modes.ts, modeOf). The screen's size and not the
 * window's, so a window made narrow stays in its mode.
 */
export function alwaysSimple(d: {
  phone: boolean;
  paired: boolean;
  /** The primary pointer is fine: `(pointer: fine)`. */
  fine: boolean;
  /** The screen's shorter side in px. */
  short: number;
}): boolean {
  return d.phone || (d.paired && (!d.fine || d.short < PHONE_SHORT));
}
