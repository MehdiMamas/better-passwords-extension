// Clickjacking guard for the inline menu. A hostile page can't read or click inside our iframe, but
// it can try to hide it (transparency, filters, overlays) while tricking the user into clicking it.
// Before filling, the content script checks that the menu is really there and really visible.

const MIN_OPACITY = 0.99;

/**
 * Properties that hide an element's content while it still takes clicks. Masks matter most: they
 * hide the menu completely, and Chromium's IntersectionObserver v2 doesn't treat them as hiding it
 * (DOM-based extension clickjacking, Tóth 2025, with mask instead of opacity).
 */
const HIDING_IMAGES = ["mask-image", "-webkit-mask-image", "-webkit-mask-box-image-source", "mask-border-source"];

function styleHidesContent(style: CSSStyleDeclaration): boolean {
  const opacity = Number.parseFloat(style.opacity);
  const set = (property: string) => !["", "none"].includes(style.getPropertyValue(property));
  return (
    style.display === "none" ||
    style.visibility === "hidden" ||
    style.visibility === "collapse" ||
    style.getPropertyValue("content-visibility") === "hidden" ||
    opacity < MIN_OPACITY ||
    (style.filter !== "" && style.filter !== "none") ||
    (style.clipPath !== "" && style.clipPath !== "none") ||
    (style.mixBlendMode !== "" && style.mixBlendMode !== "normal") ||
    HIDING_IMAGES.some(set)
  );
}

/**
 * A field lower than this, in pixels, or with less width for its text, isn't one a person types in. That width
 * is what its padding leaves, which may be nothing. The shortest thing to sign in with, a PIN of four digits,
 * has a little over 30 in a field made for it.
 */
const FIELD_MIN = { width: 30, height: 10 };

/** How far in from an element's corners it's checked, in pixels: past its border. */
const INSET = 6;

/** Where to look for something over an element: its middle, and near each corner. */
function centreAndCorners(rect: DOMRect, inset: number): [number, number][] {
  return [
    [rect.left + rect.width / 2, rect.top + rect.height / 2],
    [rect.left + inset, rect.top + inset],
    [rect.right - inset, rect.top + inset],
    [rect.left + inset, rect.bottom - inset],
    [rect.right - inset, rect.bottom - inset],
  ];
}

/**
 * Where to look for something over a field: its middle, and where its text goes. That's at its first letter,
 * halfway and two thirds along, each near the top and the bottom of the letters. Over the rest, the site may
 * have an icon or a button of its own ("Show password"): in the padding, or at the end, which only a long text
 * reaches. Nowhere, for a field too small to type in.
 */
function centreAndText(field: HTMLInputElement, style: CSSStyleDeclaration): [number, number][] {
  const rect = field.getBoundingClientRect();
  // the style's lengths are from before a `zoom` or a `transform`
  const scale = field.offsetWidth > 0 ? rect.width / field.offsetWidth : 1;
  const px = (property: string) => (Number.parseFloat(style.getPropertyValue(property)) || 0) * scale;
  const edge = (side: string) => px(`border-${side}-width`) + px(`padding-${side}`);
  // the side the text starts on
  const rtl = style.direction === "rtl";
  const align = style.textAlign;
  const fromRight = align === "right" || (align === "end" ? !rtl : rtl && align !== "left");
  // some make room for their icon with an indent
  const indent = px("text-indent");
  const left = rect.left + edge("left") + (rtl ? 0 : indent);
  const right = rect.right - edge("right") - (rtl ? indent : 0);
  const width = right - left;
  if (width < FIELD_MIN.width || rect.height < FIELD_MIN.height) return [];
  // the letters are as high as the font, and halfway up what the padding leaves
  const font = px("font-size");
  const line = (rect.top + edge("top") + rect.bottom - edge("bottom")) / 2;
  const text = [font / 4, width / 2, (width * 2) / 3].flatMap((along): [number, number][] => {
    const x = fromRight ? right - along : left + along;
    return [
      [x, line - font * 0.4],
      [x, line + font * 0.4],
    ];
  });
  return [[rect.left + rect.width / 2, rect.top + rect.height / 2], ...text];
}

/**
 * Whether a field of the page is plainly there to see: in view, nothing around it hiding it, and nothing
 * over its middle or where its text goes but its own label. `ours`: our own elements, which may be over it
 * (an open menu, an icon). For a fill nobody asked for (docs/fill-on-load.md); one the user asks for takes
 * less (see fillCredentials).
 *
 * It catches a field that's plainly covered, not one a page is set on hiding: a cover that lets clicks
 * through isn't seen here, and one in the field's own label passes for a floating label.
 */
export function isPlainlyVisible(field: HTMLInputElement, ours: readonly Element[] = []): boolean {
  const view = field.ownerDocument.defaultView;
  if (!view || !field.isConnected) return false;
  // what it's drawn in: its slot, its parent, or the component it's in the shadow root of. Read past the
  // element's own properties: a form's fields hide them (`<button name="assignedSlot">`), and this would go
  // round for ever, or never see the transparent box the form is in
  const around = (el: Element): Element | null =>
    Reflect.get(Element.prototype, "assignedSlot", el) ??
    Reflect.get(Node.prototype, "parentElement", el) ??
    (Node.prototype.getRootNode.call(el) as Partial<ShadowRoot>).host ??
    null;
  for (let el: Element | null = field; el; el = around(el)) {
    if (styleHidesContent(view.getComputedStyle(el))) return false;
  }
  const points = centreAndText(field, view.getComputedStyle(field));
  if (points.length === 0) return false;
  return points.every(([x, y]) => {
    // nothing, for a point out of view
    const topIn = (root: Document | ShadowRoot) => root.elementsFromPoint(x, y).find((el) => !ours.includes(el));
    let top = topIn(field.ownerDocument);
    // a component is what the page sees there: what's on top inside it (its own root gives the component back)
    for (let inside = top?.shadowRoot; inside; ) {
      const next = topIn(inside);
      if (!next || next === top) break;
      top = next;
      inside = next.shadowRoot;
    }
    return top === field || top?.closest("label")?.control === field;
  });
}

/** What puts an element in the top layer, where it may cover the menu. */
const TOP_LAYER = ":popover-open, :modal, :fullscreen";

/**
 * The page's top-layer elements that are below the menu: those open when it last entered the top
 * layer (it goes in above them), and that haven't left the top layer since. To get above the menu,
 * one would have to leave and come back, and then it's no longer below.
 *
 * A sign-in in a modal dialog needs this: the menu goes inside the dialog (see top-layer.ts), and
 * the dialog stays open under it the whole time. So do pages that keep an empty popover open.
 */
export class TopLayerBelow {
  readonly #below = new Set<Element>();
  #stop: AbortController | undefined;

  /** Right after the menu entered the top layer: what's open now, other than `ours`, is below it. */
  record(doc: Document, ours: readonly Element[]): void {
    this.clear();
    for (const el of doc.querySelectorAll(TOP_LAYER)) if (!ours.includes(el)) this.#below.add(el);
    if (this.#below.size === 0) return;
    this.#stop = new AbortController();
    // beforetoggle comes synchronously as an element leaves, and as it comes back (after being
    // taken off the page and put back, which sends nothing); a dialog in older browsers sends only
    // close, and fullscreen only fullscreenchange
    const left = (event: Event) => {
      if (event.target instanceof Element) this.#below.delete(event.target);
    };
    const options = { capture: true, signal: this.#stop.signal };
    const view = doc.defaultView;
    for (const type of ["beforetoggle", "close"]) view?.addEventListener(type, left, options);
    doc.addEventListener("fullscreenchange", left, options);
  }

  /** Whether `el` is one of the page's elements below the menu. */
  has(el: Element): boolean {
    if (!this.#below.has(el)) return false;
    // one that left without our hearing of it (taken off the page, say) is no longer below
    if (el.isConnected && el.matches(TOP_LAYER)) return true;
    this.#below.delete(el);
    return false;
  }

  clear(): void {
    this.#stop?.abort();
    this.#stop = undefined;
    this.#below.clear();
  }
}

/**
 * True if `host` is open, fully opaque all the way up, and topmost across its whole area. `ours`:
 * other top-layer elements of ours (the passkey icon in a field), which don't count as the page's.
 * `below`: the page's top-layer elements known to be below the menu, which can't cover it.
 */
export function isMenuGenuinelyVisible(
  host: HTMLElement,
  view: Window = window,
  ours: readonly Element[] = [],
  below?: TopLayerBelow,
): boolean {
  if (!host.isConnected || !host.matches(":popover-open")) return false;

  for (let el: Element | null = host; el; el = el.parentElement) {
    if (styleHidesContent(view.getComputedStyle(el))) return false;
  }

  const rect = host.getBoundingClientRect();
  if (rect.width < 20 || rect.height < 20) return false;
  if (rect.right <= 0 || rect.bottom <= 0 || rect.left >= view.innerWidth || rect.top >= view.innerHeight) {
    return false;
  }

  // The menu lives in the top layer, so normal page content can't cover it. Anything else the page
  // put in the top layer after us could, so refuse while any other popover, modal or fullscreen
  // element is open (a fullscreen element with pointer-events: none would cover it unseen), unless
  // it's known to be below the menu.
  const others = view.document.querySelectorAll(TOP_LAYER);
  if (Array.from(others).some((el) => el !== host && !ours.includes(el) && !below?.has(el))) return false;

  // Hit-test the corners and centre. This catches covering elements that take clicks; overlays
  // with pointer-events: none are invisible to hit-testing, which is why the menu page also tracks
  // its own visibility with IntersectionObserver v2 where the browser supports it.
  return centreAndCorners(rect, INSET).every(([x, y]) => view.document.elementsFromPoint(x, y)[0] === host);
}

/**
 * Remembers since when the menu has been genuinely visible, checking every frame while it's open.
 * A page can't see a click inside our frame, but it notices one right after (focus moves to the
 * frame) and could make a hidden menu visible again before the fill is checked. Requiring the
 * menu to have stayed visible for a while beforehand defeats that: a menu hidden until the click
 * never qualifies. Chromium's IntersectionObserver v2 does the same inside the menu page; this
 * covers browsers without it (Firefox).
 *
 * A move starts the wait again too: a page can move the field around so that the menu, which
 * follows it, jumps under the pointer and catches a click meant for something else (mouse-following).
 */
export class VisibilityWatch {
  #visibleSince: number | undefined;
  #where: string | undefined;
  #running = false;

  constructor(
    private readonly isVisible: () => boolean,
    private readonly now: () => number = () => performance.now(),
    private readonly nextFrame: (callback: () => void) => void = (callback) => requestAnimationFrame(callback),
    /** Where the menu is on screen, in any form that changes when it moves. */
    private readonly where: () => string = () => "",
  ) {}

  start(): void {
    this.#visibleSince = undefined;
    this.#where = undefined;
    if (this.#running) return;
    this.#running = true;
    const tick = () => {
      if (!this.#running) return;
      this.#sample();
      this.nextFrame(tick);
    };
    this.nextFrame(tick);
  }

  stop(): void {
    this.#running = false;
    this.#visibleSince = undefined;
  }

  /** Visible now, and without a break for at least the last `ms`. */
  steadilyVisible(ms: number): boolean {
    if (!this.#running) return false;
    this.#sample();
    return this.#visibleSince !== undefined && this.now() - this.#visibleSince >= ms;
  }

  #sample(): void {
    const where = this.where();
    const moved = this.#where !== undefined && where !== this.#where;
    this.#where = where;
    if (!this.isVisible()) this.#visibleSince = undefined;
    else if (moved) this.#visibleSince = this.now();
    else this.#visibleSince ??= this.now();
  }
}
