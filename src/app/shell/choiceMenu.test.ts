import { afterEach, describe, expect, it, vi } from 'vitest';
import { ICONS } from '../icons.js';
import { createChoiceMenu } from './choiceMenu.js';
import type { ChoiceMenu } from './choiceMenu.js';

// The header's dropdown of choices: the keyboard, a press outside, the focus leaving, and one menu at a time.

type Fruit = 'apple' | 'pear' | 'plum';

interface Setup {
    readonly menu: ChoiceMenu;
    readonly button: HTMLButtonElement;
    readonly list: HTMLElement;
    readonly items: HTMLButtonElement[];
    readonly onChoose: ReturnType<typeof vi.fn>;
    chosen: Fruit;
}

const menus: ChoiceMenu[] = [];

// Labels outside the translation files show as they are.
function setup(role: string = 'fruit'): Setup {
    const onChoose = vi.fn();
    const state: { chosen: Fruit } = { chosen: 'pear' };
    const menu = createChoiceMenu<Fruit>({
        role,
        label: 'shell.theme.label',
        buttonLabel: 'shell.theme.current',
        choices: [
            { id: 'apple', label: 'Apple', icon: ICONS.sun },
            { id: 'pear', label: 'Pear', icon: ICONS.moon },
            { id: 'plum', label: 'Plum', icon: ICONS.desktop },
        ],
        current: () => state.chosen,
        onChoose: id => {
            onChoose(id);
            state.chosen = id;
        },
    });
    menus.push(menu);
    document.body.append(menu.element);
    const button = menu.element.querySelector<HTMLButtonElement>(`[data-role="${role}"]`) as HTMLButtonElement;

    return {
        menu,
        button,
        list: menu.element.querySelector<HTMLElement>('[role="menu"]') as HTMLElement,
        items: [...menu.element.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')],
        onChoose,
        get chosen() {
            return state.chosen;
        },
        set chosen(value) {
            state.chosen = value;
        },
    };
}

// An icon as the page serializes it once drawn.
function drawn(icon: string): string {
    const host = document.createElement('span');
    host.innerHTML = icon;

    return host.innerHTML;
}

function press(target: Element, key: string, options: KeyboardEventInit = {}): void {
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options }));
}

function focusedChoice(): string | undefined {
    return document.activeElement instanceof HTMLElement ? document.activeElement.dataset.choice : undefined;
}

describe('createChoiceMenu', () => {
    afterEach(() => {
        for (const menu of menus.splice(0)) {
            menu.dispose();
        }

        document.body.replaceChildren();
    });

    it('opens from an arrow at the choice in force, and moves round with the arrows, Home and End', () => {
        // Arrange
        const { button, list, items } = setup();
        const visited: Array<string | undefined> = [];

        // Act
        press(button, 'ArrowDown');
        visited.push(focusedChoice());
        for (const key of ['ArrowDown', 'ArrowDown', 'ArrowUp', 'Home', 'ArrowUp', 'End']) {
            press(document.activeElement ?? list, key);
            visited.push(focusedChoice());
        }

        // Assert
        expect(button.getAttribute('aria-expanded')).toBe('true');
        expect(visited).toEqual(['pear', 'plum', 'apple', 'plum', 'apple', 'plum', 'plum']);
        expect(items.map(item => item.getAttribute('tabindex'))).toEqual(['-1', '-1', '-1']);
    });

    it('picks a choice, closes and gives the focus back to its button, and leaves the choice in force alone', () => {
        // Arrange
        const setupResult = setup();
        const { button, list, items, onChoose } = setupResult;
        button.click();

        // Act
        items[1]?.click();
        const afterSame = { calls: onChoose.mock.calls.length, isHidden: list.hidden, focus: document.activeElement };
        button.click();
        items[2]?.click();

        // Assert
        expect(afterSame).toEqual({ calls: 0, isHidden: true, focus: button });
        expect(onChoose.mock.calls).toEqual([['plum']]);
        expect(setupResult.chosen).toBe('plum');
        expect(list.hidden).toBe(true);
        expect(document.activeElement).toBe(button);
    });

    it('closes again from its button, and on a press outside without taking the focus', () => {
        // Arrange
        const { button, list } = setup();
        const outside = document.createElement('button');
        document.body.append(outside);
        button.click();

        // Act
        button.click();
        const afterToggle = { isHidden: list.hidden, focus: document.activeElement };
        button.click();
        list.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        const afterInside = list.hidden;
        outside.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));

        // Assert
        expect(afterToggle).toEqual({ isHidden: true, focus: button });
        expect(afterInside).toBe(false);
        expect(list.hidden).toBe(true);
        expect(button.getAttribute('aria-expanded')).toBe('false');
    });

    it('closes on Tab with the focus on its button, so Tab carries on from there', () => {
        // Arrange
        const { button, list, items } = setup();
        button.click();

        // Act
        press(items[1] as HTMLButtonElement, 'Tab');

        // Assert
        expect(list.hidden).toBe(true);
        expect(document.activeElement).toBe(button);
    });

    it('closes when the focus goes elsewhere, e.g. to a dialog', () => {
        // Arrange
        const { button, list, items } = setup();
        const dialog = document.createElement('div');
        document.body.append(dialog);
        button.click();

        // Act
        items[1]?.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: button }));
        const afterButton = list.hidden;
        items[1]?.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: dialog }));

        // Assert
        expect(afterButton).toBe(false);
        expect(list.hidden).toBe(true);
    });

    it('keeps one menu open at a time', () => {
        // Arrange
        const first = setup('first');
        const second = setup('second');
        first.button.click();

        // Act
        second.button.click();

        // Assert
        expect(first.list.hidden).toBe(true);
        expect(first.menu.isOpen).toBe(false);
        expect(second.list.hidden).toBe(false);
        expect(document.activeElement).toBe(second.items[1]);
    });

    it('shows a choice made elsewhere once told to update', () => {
        // Arrange
        const setupResult = setup();
        const { menu, button, items } = setupResult;

        // Act
        setupResult.chosen = 'apple';
        menu.update();

        // Assert
        expect(button.innerHTML).toBe(drawn(ICONS.sun));
        expect(button.getAttribute('aria-label')).toBe('Theme: Apple');
        expect(items.map(item => item.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false']);
    });
});
