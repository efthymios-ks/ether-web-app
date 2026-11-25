import { displayText, h, setTranslatedAttribute } from '../dom.js';
import { ICONS } from '../icons.js';
import type { DisplayText, TranslationKey } from '../localization/translationTypes.js';

// A header button that opens a menu of choices, one of them in force (the menu button pattern, with
// menuitemradio rows drawn as the app's menu rows). The button shows the choice in force as an icon; the menu opens
// under it, aligned to its inline end, with the focus on that choice. The arrows, Home and End move between rows,
// Enter or Space picks one, and Escape closes the menu with the focus back on the button. Tab closes it and moves
// on from the button; a press outside, or the focus going elsewhere, closes it too. One menu is open at a time.

export interface MenuChoice<Id extends string> {
    readonly id: Id;
    // A translation, or words shown as they are, e.g. a language's own name.
    readonly label: DisplayText;
    // Trusted markup from ICONS.
    readonly icon: string;
    // The language the label is written in, e.g. "el" for "Ελληνικά".
    readonly lang?: string;
}

export interface ChoiceMenuOptions<Id extends string> {
    // The button's data-role.
    readonly role: string;
    // The menu's accessible name, e.g. "Language".
    readonly label: TranslationKey;
    // The button's accessible name and tooltip, with the choice in force as {name}: "Language: English".
    readonly buttonLabel: TranslationKey;
    readonly choices: readonly MenuChoice<Id>[];
    readonly current: () => Id;
    // Called with a choice other than the one in force.
    readonly onChoose: (id: Id) => void;
}

export interface ChoiceMenu {
    readonly element: HTMLElement;
    readonly isOpen: boolean;
    // Shows the choice in force on the button and in the menu, e.g. after it changed.
    update(): void;
    close(): void;
    dispose(): void;
}

type Step = (index: number, count: number) => number;

// Where each key moves the focus from the row at `index` (-1 when no row has it).
const STEPS: Readonly<Record<string, Step>> = Object.freeze({
    ArrowDown: (index, count) => (index + 1) % count,
    ArrowUp: (index, count) => (index <= 0 ? count - 1 : index - 1),
    Home: () => 0,
    End: (_, count) => count - 1,
});

let menuCounter = 0;
// Closes the menu that is open, if any, without moving the focus.
let closeOpenMenu: (() => void) | undefined;

export function createChoiceMenu<Id extends string>(options: ChoiceMenuOptions<Id>): ChoiceMenu {
    const menuId = `choice-menu-${++menuCounter}`;
    let isOpen = false;
    let shownId: Id | undefined;

    const button = h('button', {
        class: 'icon-button',
        dataset: { role: options.role },
        attrs: { 'type': 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-controls': menuId },
    });
    const items = options.choices.map(choice => h('button', {
        class: 'menu-item choice-menu-item',
        dataset: { choice: choice.id },
        attrs: { 'type': 'button', 'role': 'menuitemradio', 'aria-checked': 'false', 'tabindex': '-1' },
        children: [
            h('span', { class: 'menu-icon', html: choice.icon, attrs: { 'aria-hidden': 'true' } }),
            h('span', { class: 'menu-label', ...displayText(choice.label), attrs: { lang: choice.lang } }),
            h('span', { class: 'menu-check', html: ICONS.check, attrs: { 'aria-hidden': 'true' } }),
        ],
        on: { click: () => choose(choice.id) },
    }));
    const menu = h('div', {
        class: 'choice-menu-list',
        attrs: { id: menuId, role: 'menu', hidden: true },
        translatedAttrs: { 'aria-label': options.label },
        children: items,
    });
    const element = h('div', { class: 'choice-menu', children: [button, menu] });

    const focusItem = (index: number): void => {
        items[index]?.focus();
    };

    const currentIndex = (): number => {
        const currentId = options.current();

        return Math.max(0, options.choices.findIndex(choice => choice.id === currentId));
    };

    const onOutsidePointer = (event: Event): void => {
        if (!(event.target instanceof Node) || !element.contains(event.target)) {
            close(false);
        }
    };

    const close = (refocus: boolean): void => {
        if (!isOpen) {
            return;
        }

        isOpen = false;
        if (closeOpenMenu === closeQuietly) {
            closeOpenMenu = undefined;
        }

        document.removeEventListener('pointerdown', onOutsidePointer, true);
        button.setAttribute('aria-expanded', 'false');
        if (refocus) {
            button.focus();
        }

        menu.hidden = true;
    };

    const closeQuietly = (): void => close(false);

    const open = (): void => {
        if (!isOpen) {
            closeOpenMenu?.();
            closeOpenMenu = closeQuietly;
            isOpen = true;
            menu.hidden = false;
            button.setAttribute('aria-expanded', 'true');
            document.addEventListener('pointerdown', onOutsidePointer, true);
        }

        focusItem(currentIndex());
    };

    const choose = (id: Id): void => {
        close(true);
        if (id !== options.current()) {
            options.onChoose(id);
        }
    };

    button.addEventListener('click', () => {
        if (isOpen) {
            close(true);

            return;
        }

        open();
    });
    button.addEventListener('keydown', event => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            open();
        }
    });
    menu.addEventListener('keydown', event => {
        // The focus goes back to the button first, so Tab carries on from there.
        if (event.key === 'Tab') {
            close(true);

            return;
        }

        const step = STEPS[event.key];
        if (step == null) {
            return;
        }

        event.preventDefault();
        const index = items.findIndex(item => item === document.activeElement);
        focusItem(step(index, items.length));
    });
    element.addEventListener('keydown', event => {
        if (event.key === 'Escape' && isOpen) {
            event.preventDefault();
            event.stopPropagation();
            close(true);
        }
    });
    // E.g. a dialog that opens over the page takes the focus.
    element.addEventListener('focusout', event => {
        if (event.relatedTarget instanceof Node && !element.contains(event.relatedTarget)) {
            close(false);
        }
    });

    const update = (): void => {
        const currentId = options.current();
        const choice = options.choices.find(item => item.id === currentId) ?? options.choices[0];
        if (choice == null) {
            return;
        }

        if (shownId !== choice.id) {
            shownId = choice.id;
            button.innerHTML = choice.icon;
        }

        const label = { key: options.buttonLabel, params: { name: choice.label } };
        setTranslatedAttribute(button, 'aria-label', label);
        setTranslatedAttribute(button, 'data-tooltip', label);
        items.forEach((item, index) => {
            const isChecked = String(options.choices[index]?.id === currentId);
            if (item.getAttribute('aria-checked') !== isChecked) {
                item.setAttribute('aria-checked', isChecked);
            }
        });
    };

    update();

    return {
        element,
        get isOpen() {
            return isOpen;
        },
        update,
        close: () => close(false),
        dispose: () => close(false),
    };
}
