// Fill on load (docs/fill-on-load.md): whether a page's sign-in form may be filled unasked.

import { fieldKind, isUnsurePasswordField } from "./fields.ts";
import { deepQueryAll, formOf } from "./shadow.ts";
import { isGone } from "./submission.ts";

const TYPED_INTO = new Set(["", "text", "email", "tel", "password", "search", "url", "number"]);

/**
 * Whether `doc` has one sign-in form, sure to be one (a sign-up's password field, or a page that
 * might be either, is not), with nothing in any of its fields: what the user typed is never replaced.
 */
export function mayFillOnLoad(doc: Document): boolean {
  const passwords = deepQueryAll<HTMLInputElement>(doc, "input").filter((el) => el.type === "password" && !isGone(el));
  const [password] = passwords;
  if (passwords.length !== 1 || !password) return false;
  if (fieldKind(password) !== "login" || isUnsurePasswordField(password)) return false;
  const scope = formOf(password) ?? doc;
  return deepQueryAll<HTMLInputElement>(scope, "input").every((el) => !TYPED_INTO.has(el.type) || el.value === "");
}
