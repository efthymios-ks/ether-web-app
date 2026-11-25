// Brings happy-dom, which the UI tests run on, closer to a browser where a library depends on the difference.

// A browser has one nodeName getter, on Node.prototype, that names every kind of node. happy-dom's getter there
// doesn't know elements (Element overrides it), and DOMPurify reads the name through Node.prototype, so under
// happy-dom every element would look nameless and be removed. This getter asks the node's own class first.
// A test file that runs in Node instead (@vitest-environment node) has no Node to fix.
const nodeName = typeof Node === 'undefined'
    ? undefined
    : Object.getOwnPropertyDescriptor(Node.prototype, 'nodeName');
if (nodeName?.get != null) {
    const baseGetter = nodeName.get;
    Object.defineProperty(Node.prototype, 'nodeName', {
        ...nodeName,
        get(this: Node): string {
            let owner: object | null = Object.getPrototypeOf(this);
            while (owner != null && owner !== Node.prototype) {
                const getter = Object.getOwnPropertyDescriptor(owner, 'nodeName')?.get;
                if (getter != null) {
                    return getter.call(this);
                }

                owner = Object.getPrototypeOf(owner);
            }

            return baseGetter.call(this);
        },
    });
}
