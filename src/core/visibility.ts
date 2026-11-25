// Who sees this device among nearby devices (the `visibleTo` setting): everyone in the room, only the devices it
// paired with, or no one. "Everyone for 10 minutes" is a window on top of the other two: while it runs the device
// is visible to everyone, and when it ends the setting counts again as it stands.

export type Visibility = 'everyone' | 'paired' | 'none';

export const VISIBILITIES: readonly Visibility[] = Object.freeze(['everyone', 'paired', 'none']);

export const EVERYONE_WINDOW_MS = 10 * 60_000;

// The two settings the window is made of.
export interface VisibilitySettings {
    readonly visibleTo: Visibility;
    // Epoch milliseconds; 0 for no window.
    readonly visibleToEveryoneUntil: number;
}

export function isVisibility(value: unknown): value is Visibility {
    return VISIBILITIES.includes(value as Visibility);
}

// When the "Everyone for 10 minutes" window ends, or undefined while none runs. A window never counts when the
// setting is Everyone already, when its end has passed, or when its end lies further ahead than a window lasts
// (a clock set back, or a stored value that makes no sense), so it can't keep a device visible for longer.
export function everyoneWindowEnd(settings: VisibilitySettings, now: number): number | undefined {
    const until = settings.visibleToEveryoneUntil;
    const isRunning = settings.visibleTo !== 'everyone' && until > now && until - now <= EVERYONE_WINDOW_MS;

    return isRunning ? until : undefined;
}

export function effectiveVisibility(settings: VisibilitySettings, now: number): Visibility {
    return everyoneWindowEnd(settings, now) == null ? settings.visibleTo : 'everyone';
}

// The end of a window that starts now.
export function startEveryoneWindow(now: number): number {
    return now + EVERYONE_WINDOW_MS;
}
