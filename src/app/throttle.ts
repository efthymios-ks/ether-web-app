// Runs `task` at most once per `intervalMs`, after the first request in each window (TR-10: ≤ 10 redraws a second).

export interface Throttle {
    schedule(): void;
    flush(): void;
    cancel(): void;
}

export function createThrottle(task: () => void, intervalMs: number): Throttle {
    let timer: ReturnType<typeof setTimeout> | undefined;

    const run = (): void => {
        timer = undefined;
        task();
    };

    return {
        schedule: () => {
            timer ??= setTimeout(run, intervalMs);
        },
        flush: () => {
            if (timer == null) {
                return;
            }

            clearTimeout(timer);
            run();
        },
        cancel: () => {
            if (timer != null) {
                clearTimeout(timer);
                timer = undefined;
            }
        },
    };
}

export interface DebounceOptions {
    // The longest a run waits after the first call it answers. Without it, calls that keep coming less than
    // `delayMs` apart, such as transfer events several times a second, would hold the run back as long as they last.
    readonly maxWaitMs?: number;
}

// Waits until calls stop for `delayMs`, then runs once; with `maxWaitMs`, no later than that after the first call.
export function createDebounce(task: () => void, delayMs: number, options: DebounceOptions = {}): Throttle {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let firstCallAt: number | undefined;

    const run = (): void => {
        timer = undefined;
        firstCallAt = undefined;
        task();
    };

    return {
        schedule: () => {
            const now = Date.now();
            firstCallAt ??= now;
            if (timer != null) {
                clearTimeout(timer);
            }

            const untilMaxWait = options.maxWaitMs == null ? delayMs : firstCallAt + options.maxWaitMs - now;
            timer = setTimeout(run, Math.max(0, Math.min(delayMs, untilMaxWait)));
        },
        flush: () => {
            if (timer == null) {
                return;
            }

            clearTimeout(timer);
            run();
        },
        cancel: () => {
            if (timer != null) {
                clearTimeout(timer);
                timer = undefined;
            }

            firstCallAt = undefined;
        },
    };
}
