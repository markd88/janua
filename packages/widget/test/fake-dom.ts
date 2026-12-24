import { vi } from "vitest";

/** Every element the widget has created, in that order. */
export const created: FakeElement[] = [];

/** Stands in for any element: a tree of classes and plain properties, enough for the widget to run without a browser. */
export class FakeElement extends EventTarget {
  [property: string]: unknown;
  className = "";
  textContent = "";
  innerHTML = "";
  value = "";
  hidden = false;
  disabled = false;
  parent: FakeElement | undefined;
  children: FakeElement[] = [];
  style = { setProperty: vi.fn() };
  setAttribute = vi.fn();
  removeAttribute = vi.fn();
  scrollIntoView = vi.fn();
  classList = {
    contains: (name: string) => this.className.split(" ").includes(name),
    toggle: (name: string, isOn: boolean) => {
      const others = this.className.split(" ").filter((other) => other !== name);
      this.className = [...others, ...(isOn ? [name] : [])].join(" ");
    },
  };

  get nextElementSibling(): FakeElement | null {
    const siblings = this.parent?.children ?? [];
    return siblings[siblings.indexOf(this) + 1] ?? null;
  }

  append(...nodes: (FakeElement | string)[]): void {
    for (const node of nodes) if (typeof node !== "string") this.appendChild(node);
  }

  appendChild(child: FakeElement): void {
    child.remove();
    child.parent = this;
    this.children.push(child);
  }

  after(element: FakeElement): void {
    element.parent = this.parent;
    this.parent!.children.splice(this.parent!.children.indexOf(this) + 1, 0, element);
  }

  replaceWith(element: FakeElement): void {
    this.after(element);
    this.remove();
  }

  replaceChildren(): void {
    for (const child of [...this.children]) child.remove();
  }

  remove(): void {
    if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this);
    this.parent = undefined;
  }

  focus(): void {
    (document as unknown as { activeElement: unknown }).activeElement = this;
  }

  /** Finds by one class. An element that is only in `innerHTML` is made when it is first asked for. */
  querySelector(selector: string): FakeElement | null {
    const name = selector.slice(1);
    const found = this.descendants().find((element) => element.classList.contains(name));
    if (found || !this.innerHTML.includes(`class="${name}"`)) return found ?? null;
    const element = new FakeElement();
    element.className = name;
    this.appendChild(element);
    return element;
  }

  descendants(): FakeElement[] {
    return this.children.flatMap((child) => [child, ...child.descendants()]);
  }
}
