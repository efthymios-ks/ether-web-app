import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDebounce, createThrottle } from './throttle.js';

// Throttle: at most once per window. Debounce: once calls stop, or, with maxWaitMs, no later than that.

describe('createThrottle', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('runs once per window, however often it is asked', () => {
        // Arrange
        const task = vi.fn();
        const throttle = createThrottle(task, 100);

        // Act
        for (let tick = 0; tick < 10; tick++) {
            throttle.schedule();
            vi.advanceTimersByTime(25);
        }

        // Assert
        expect(task).toHaveBeenCalledTimes(2);
    });
});

describe('createDebounce', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('runs once, after the calls stop for the delay', () => {
        // Arrange
        const task = vi.fn();
        const debounce = createDebounce(task, 300);

        // Act
        for (let tick = 0; tick < 10; tick++) {
            debounce.schedule();
            vi.advanceTimersByTime(100);
        }

        const beforeQuiet = task.mock.calls.length;
        vi.advanceTimersByTime(300);

        // Assert
        expect(beforeQuiet).toBe(0);
        expect(task).toHaveBeenCalledTimes(1);
    });

    it('runs no later than maxWaitMs after the first call while calls keep coming', () => {
        // Arrange
        const task = vi.fn();
        const debounce = createDebounce(task, 300, { maxWaitMs: 1000 });

        // Act
        for (let tick = 0; tick < 25; tick++) {
            debounce.schedule();
            vi.advanceTimersByTime(100);
        }

        // Assert
        expect(task).toHaveBeenCalledTimes(2);
    });

    it('runs a pending call on flush, and forgets it on cancel', () => {
        // Arrange
        const task = vi.fn();
        const debounce = createDebounce(task, 300, { maxWaitMs: 1000 });

        // Act
        debounce.schedule();
        debounce.flush();
        debounce.schedule();
        debounce.cancel();
        vi.advanceTimersByTime(2000);

        // Assert
        expect(task).toHaveBeenCalledTimes(1);
    });
});
