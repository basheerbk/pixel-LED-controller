/** True when Web Bluetooth API is exposed (secure context + supported browser). */
export function hasWebBluetooth(): boolean {
  return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
}

/** Chromium-based Google Chrome (excludes Edge, Opera, etc.). */
export function isChrome(): boolean {
  const ua = navigator.userAgent;
  return /Chrome\//.test(ua) && !/Edg\//.test(ua) && !/OPR\//.test(ua);
}

/** Chromium-based Microsoft Edge. */
export function isEdge(): boolean {
  return /Edg\//.test(navigator.userAgent);
}

export function isChromeOrEdge(): boolean {
  return isChrome() || isEdge();
}

/** iPhone, iPad, or iPod — includes iPadOS desktop UA. */
export function isIOS(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  if (/iPhone|iPod|iPad/.test(ua)) return true;
  return navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
}

/** Bluefy — Web BLE browser for iOS. */
export function isBluefy(): boolean {
  return /Bluefy/i.test(navigator.userAgent);
}

export const BLUEFY_APP_STORE_URL =
  'https://apps.apple.com/us/app/bluefy-web-ble-browser/id1492822055';

export function getBrowserLabel(): string {
  const ua = navigator.userAgent;
  if (isBluefy()) return 'Bluefy';
  if (/Edg\//.test(ua)) return 'Microsoft Edge';
  if (/Firefox\//.test(ua)) return 'Firefox';
  if (/OPR\//.test(ua)) return 'Opera';
  if (/SamsungBrowser\//.test(ua)) return 'Samsung Internet';
  if (/Chrome\//.test(ua)) return 'Google Chrome';
  if (/Safari\//.test(ua)) return 'Safari';
  return 'your browser';
}

/** Mpix controller needs Chrome/Edge (desktop/Android) or Bluefy on iOS. */
export function supportsMpixBrowser(): boolean {
  if (!window.isSecureContext) return false;
  if (!hasWebBluetooth()) return false;
  if (isChromeOrEdge()) return true;
  if (isIOS() && isBluefy()) return true;
  return false;
}

export type BrowserWarningContent = {
  title: string;
  detail: string;
  note?: string;
  actionLabel?: string;
  actionHref?: string;
};

export function getBrowserWarningContent(): BrowserWarningContent | null {
  if (supportsMpixBrowser()) return null;

  if (!window.isSecureContext) {
    return {
      title: 'Secure connection required',
      detail:
        'Open Mpix over HTTPS (or localhost). Web Bluetooth requires a secure connection.',
    };
  }

  if (isIOS()) {
    return {
      title: 'Install Bluefy',
      detail:
        'Safari on iPhone cannot connect to Mpix signs over Bluetooth. Please install the Bluefy web browser, then open this page in Bluefy.',
      note: 'Bluefy is a Web Bluetooth browser for iOS.',
      actionLabel: 'Get Bluefy on the App Store',
      actionHref: BLUEFY_APP_STORE_URL,
    };
  }

  if (!hasWebBluetooth()) {
    return {
      title: 'Unsupported browser',
      detail: `${getBrowserLabel()} does not support Web Bluetooth. Use Google Chrome or Microsoft Edge instead.`,
      note: 'Safari, Firefox, and most other browsers do not support Web Bluetooth.',
    };
  }

  return {
    title: 'Unsupported browser',
    detail: `${getBrowserLabel()} is not supported. Mpix requires Google Chrome or Microsoft Edge to pair with your sign.`,
    note: 'Safari, Firefox, and most other browsers do not support Web Bluetooth.',
  };
}

/** @deprecated Use getBrowserWarningContent() */
export function browserSupportIssue(): string | null {
  return getBrowserWarningContent()?.detail ?? null;
}
