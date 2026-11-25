import type { DevicePlatform, DeviceType } from '../../core/deviceInfo.js';
import { h } from '../dom.js';
import { ICONS } from '../icons.js';
import type { DisplayText, TranslationKey } from '../localization/translationTypes.js';

// How a nearby device's type reads and looks. The type comes from the other device, so unknown ones fall back.

const DEVICE_TYPE_LABELS: Readonly<Record<DeviceType, TranslationKey>> = Object.freeze({
    phone: 'nearby.deviceTypes.phone',
    tablet: 'nearby.deviceTypes.tablet',
    desktop: 'nearby.deviceTypes.desktop',
});

const DEVICE_TYPE_ICONS: Readonly<Record<DeviceType, string>> = Object.freeze({
    phone: ICONS.phone,
    tablet: ICONS.tablet,
    desktop: ICONS.desktop,
});

export function deviceTypeLabel(deviceType: DeviceType): TranslationKey {
    const labels: Partial<Record<string, TranslationKey>> = DEVICE_TYPE_LABELS;

    return labels[deviceType] ?? 'nearby.deviceTypes.unknown';
}

// The tag beside a device's name: its platform, e.g. "iPad", which reads the same in every language, or its
// translated type when an older build sent none.
export function devicePlatformLabel(device: {
    readonly deviceType: DeviceType;
    readonly platform?: DevicePlatform;
}): DisplayText {
    return device.platform ?? { key: deviceTypeLabel(device.deviceType) };
}

export function deviceTypeIcon(deviceType: DeviceType): HTMLElement {
    const icon = (DEVICE_TYPE_ICONS as Partial<Record<string, string>>)[deviceType] ?? ICONS.desktop;

    return h('span', { class: 'nearby-icon', html: icon, attrs: { 'aria-hidden': 'true' } });
}
