// Fill on load (docs/fill-on-load.md): whether a page's sign-in form may be filled with nobody asking,
// and when. A menu or popup fill has a person looking at the page and choosing; here there's none, so
// whatever isn't surely a plain, empty, visible sign-in is left to them.

import { fillCredentials } from "../fill.ts";
import { browserFilled } from "./browser-fill.ts";
import { fieldKind, saysItIsSignIn } from "./fields.ts";
import { composedClosest, composedParent, deepQueryAll, deepTarget, formOf } from "./shadow.ts";
import { isGone } from "./submission.ts";
import { isPlainlyVisible } from "./visibility.ts";

/** How often the page is looked at, and for how long after it loaded (a form may be drawn late). */
export const LOOK_MS = 250;
export const LOOK_FOR_MS = 5000;

const TEXT = ["", "text", "email", "tel"];
const TYPED_INTO = new Set([...TEXT, "password", "search", "url", "number"]);
/** Held down with another key, or before one: nothing is typed by these alone. */
const MODIFIERS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock"]);

/** A sign-in form that may be filled as the page loads. */
export interface LoadedSignIn {
  password: HTMLInputElement;
  /** The fields of its form: a form still being drawn has other ones a moment later. */
  fields: HTMLInputElement[];
  /** The origins its form may be sent to, for the background to judge; none for a form a script sends. */
  sendsTo: string[];
}

/**
 * The page's sign-in form, if it has exactly one and it's surely one: a password field with the account's
 * field before it, all empty and plainly there to see. Not a sign-up, a change of password, another form that
 * takes a name and a password (a user to add, a mail server's settings), or a password asked for on its own
 * (confirming a payment or a deletion, or a sign-in's second step, which may be for another account than the
 * one saved).
 */
export function signInToFill(
  doc: Document,
  isVisible: (field: HTMLInputElement) => boolean = isPlainlyVisible,
): LoadedSignIn | undefined {
  // a page served sandboxed (a file someone uploaded, say) has its host's address, but isn't its host's
  if (doc.defaultView?.origin === "null") return undefined;
  const inputs = deepQueryAll<HTMLInputElement>(doc, "input");
  const passwords = inputs.filter((el) => el.type === "password" && !isGone(el));
  const [password] = passwords;
  if (passwords.length !== 1 || !password) return undefined;
  if (fieldKind(password) !== "login" || !saysItIsSignIn(password) || browserFilled(password)) return undefined;
  const form = formOf(password);
  // all that are sent with the form, wherever they are on the page (`form="…"`). Outside any form: all of the
  // page's, as the fill looks for the username among all of them
  const fields = inputs.filter((el) => TYPED_INTO.has(el.type) && (!form || formOf(el) === form));
  if (fields.some((el) => el.value !== "")) return undefined;
  // every field the fill may take for the username, not only the likeliest
  const accounts = fields.slice(0, fields.indexOf(password)).filter((el) => TEXT.includes(el.type) && !isGone(el));
  if (!accounts.some((el) => fieldKind(el) === "login")) return undefined;
  const filled = [...accounts, password];
  if (!filled.every((el) => isVisible(el) && !mayBelongElsewhere(el))) return undefined;
  // it tells the page's styles whether what's filled matches (`:valid`), with no script
  if (filled.some((el) => el.hasAttribute("pattern"))) return undefined;
  // outside any form, the account's field may still be in one
  const forms = [...new Set(filled.map(formOf))].filter((el) => el !== null);
  const ways = forms.flatMap((el) => waysToSend(el, doc, password.baseURI));
  // in an address, a password stays in the history and the site's logs, and may go to other sites
  if (form && isSent(password) && ways.some(({ inAddress }) => inAddress)) return undefined;
  return { password, fields, sendsTo: [...new Set(ways.flatMap(({ to }) => to ?? []))] };
}

/** Whether a field is in something that names a form (`form="…"`), as a component may: it may be sent with that one. */
function mayBelongElsewhere(field: HTMLInputElement): boolean {
  const around = composedParent(field);
  return around !== null && composedClosest(around, "[form]") !== null;
}

/** Whether the browser sends a field with its form: not one without a name, but a component may send its own. */
function isSent(field: HTMLInputElement): boolean {
  return field.name !== "" || field.getRootNode() instanceof ShadowRoot;
}

/**
 * The ways a form may be sent: by itself, and by its buttons, which may be anywhere on the page
 * (`form="…"`). `to`: the origin, or the address as it is if it isn't one; none for the page itself.
 * `inAddress`: what's in the form goes in the address (GET).
 */
function waysToSend(form: HTMLFormElement, doc: Document, base: string): { to?: string; inAddress: boolean }[] {
  const buttons = deepQueryAll(doc, "[formaction], [formmethod]").filter((button) => formSentBy(button) === form);
  // the attributes: a field named "action" hides the form's own property
  const own = { action: form.getAttribute("action"), method: form.getAttribute("method") };
  const theirs = buttons.map((button) => ({
    action: button.getAttribute("formaction") ?? own.action,
    method: button.getAttribute("formmethod") ?? own.method,
  }));
  return [own, ...theirs].flatMap(({ action, method }) => {
    // GET is what the browser makes of any other word, and of none
    const inAddress = !/^(post|dialog)$/i.test(method ?? "");
    // no action sends it to the page itself
    if (!action) return [{ inAddress }];
    // where the browser takes it from `base`, never how it's written: a no-break space is an address, and
    // so are plain spaces, to Firefox
    if (!URL.canParse(action, base)) return [{ to: action, inAddress }];
    const { origin, protocol } = new URL(action, base);
    // sends it nowhere
    if (protocol === "javascript:") return [];
    return [{ to: origin === "null" ? protocol : origin, inAddress }];
  });
}

/** The form a button sends. A component's button, which its script sends, says so the same way (`form="…"`). */
function formSentBy(button: Element): Element | null {
  if (button instanceof HTMLButtonElement || button instanceof HTMLInputElement) return formOf(button);
  const id = button.getAttribute("form");
  return id ? (button.getRootNode() as Document | ShadowRoot).getElementById(id) : composedClosest(button, "form");
}

const same = <T>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((item, i) => item === b[i]);
const sameSignIn = (a: LoadedSignIn, b: LoadedSignIn) =>
  a.password === b.password && same(a.fields, b.fields) && same(a.sendsTo, b.sendsTo);

export interface LoadFillDeps {
  /** Asks the background to fill the form, which it does (or not) through `fill`. */
  ask(sendsTo: string[]): Promise<unknown>;
  /** See signInToFill; replaced in tests, where nothing is laid out. */
  isVisible?: (field: HTMLInputElement) => boolean;
}

/**
 * Fills a page once, as it loads. It looks for the sign-in form for a few seconds, asks the background
 * when one has settled, and stops for good after that, or once the user is at the form themselves.
 */
export class LoadFill {
  #usersNow = false;
  /** The form the background was asked to fill, until it has answered. */
  #asked: LoadedSignIn | undefined;

  constructor(
    private readonly deps: LoadFillDeps,
    private readonly doc: Document = document,
  ) {}

  /** The page's own events: what the user types, or a press in a field, makes the page theirs. */
  heard(event: Event): void {
    // a page can send any event itself; only the user's are trusted
    if (!event.isTrusted) return;
    if (event.type === "keydown" && MODIFIERS.has((event as KeyboardEvent).key)) return;
    if (event.type === "pointerdown" && !(deepTarget(event) instanceof HTMLInputElement)) return;
    this.#usersNow = true;
  }

  async start(): Promise<void> {
    // a tab opened behind another is filled when it's first shown
    await this.#shown();
    let before: LoadedSignIn | undefined;
    for (let waited = 0; waited <= LOOK_FOR_MS && !this.#usersNow; waited += LOOK_MS) {
      const now = this.#look();
      // the same twice in a row: a form drawn piece by piece may turn out to be a sign-up
      if (now && before && sameSignIn(now, before)) {
        this.#asked = now;
        await this.deps.ask(now.sendsTo).catch(() => {});
        this.#asked = undefined;
        return;
      }
      before = now;
      await new Promise((done) => setTimeout(done, LOOK_MS));
    }
  }

  /**
   * The background's answer. All is checked again: the user may have typed, or the page changed its form,
   * while the login was read. Without the password, it only says whether it's wanted ("needs-password").
   */
  fill(origin: string, username: string, password: string | null): string {
    const asked = this.#asked;
    const now = asked && !this.#usersNow ? this.#look() : undefined;
    if (!asked || !now || !sameSignIn(now, asked)) return "skipped";
    return fillCredentials(origin, username, password, now.password);
  }

  #look(): LoadedSignIn | undefined {
    return this.doc.visibilityState === "visible" ? signInToFill(this.doc, this.deps.isVisible) : undefined;
  }

  #shown(): Promise<void> {
    if (this.doc.visibilityState === "visible") return Promise.resolve();
    return new Promise((done) => {
      const changed = () => {
        if (this.doc.visibilityState !== "visible") return;
        this.doc.removeEventListener("visibilitychange", changed);
        done();
      };
      this.doc.addEventListener("visibilitychange", changed);
    });
  }
}
