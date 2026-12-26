// Fill on load (docs/fill-on-load.md): whether a page's sign-in form may be filled with nobody asking,
// and when. A menu or popup fill has a person looking at the page and choosing; here there's none, so
// whatever isn't surely a plain, empty, visible sign-in is left to them.

import { fillCredentials } from "../fill.ts";
import { browserFilled } from "./browser-fill.ts";
import { fieldKind, isUnsurePasswordField } from "./fields.ts";
import { deepQueryAll, deepTarget, formOf } from "./shadow.ts";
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
  /** The origins its form is sent to, for the background to judge; none for a form a script sends. */
  sendsTo: string[];
}

/**
 * The page's sign-in form, if it has exactly one and it's surely one: a password field with the account's
 * field before it, all empty and plainly there to see. Not a sign-up, a change of password, or a password
 * asked for on its own (confirming a payment or a deletion, or a sign-in's second step, which may be for
 * another account than the one saved).
 */
export function signInToFill(
  doc: Document,
  isVisible: (field: HTMLInputElement) => boolean = isPlainlyVisible,
): LoadedSignIn | undefined {
  // a page served sandboxed (a file someone uploaded, say) has its host's address, but isn't its host's
  if (doc.defaultView?.origin === "null") return undefined;
  const passwords = deepQueryAll<HTMLInputElement>(doc, "input").filter((el) => el.type === "password" && !isGone(el));
  const [password] = passwords;
  if (passwords.length !== 1 || !password) return undefined;
  if (fieldKind(password) !== "login" || isUnsurePasswordField(password) || browserFilled(password)) return undefined;
  const form = formOf(password);
  // outside any form: all of the page's, as the fill looks for the username among all of them
  const fields = deepQueryAll<HTMLInputElement>(form ?? doc, "input").filter((el) => TYPED_INTO.has(el.type));
  if (fields.some((el) => el.value !== "")) return undefined;
  // every field the fill may take for the username, not only the likeliest
  const accounts = fields.slice(0, fields.indexOf(password)).filter((el) => TEXT.includes(el.type) && !isGone(el));
  if (!accounts.some((el) => fieldKind(el) === "login")) return undefined;
  if (![...accounts, password].every(isVisible)) return undefined;
  return { password, fields, sendsTo: form ? destinations(form) : [] };
}

/** Where a form is sent by itself, or by one of its buttons; an address that isn't one is given as it is. */
function destinations(form: HTMLFormElement): string[] {
  // the attributes: a field named "action" hides the form's own property
  const actions = [
    form.getAttribute("action"),
    ...deepQueryAll(form, "[formaction]").map((button) => button.getAttribute("formaction")),
  ];
  const origins = actions.flatMap((action) => {
    // no action sends it to the page itself; "javascript:" sends it nowhere
    if (!action?.trim() || /^\s*javascript:/i.test(action)) return [];
    if (!URL.canParse(action, form.baseURI)) return [action];
    const { origin, protocol } = new URL(action, form.baseURI);
    return [origin === "null" ? protocol : origin];
  });
  return [...new Set(origins)];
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
