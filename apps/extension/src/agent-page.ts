/**
 * The account a sign-in page shows as fixed, for agent sign-in (src/background/agent-sign-in.ts): a
 * username or email field beside a password field that the user can't edit (hidden, read-only or
 * disabled), as on a password-only step. Injected on its own, so it uses nothing from outside.
 * shortcut: account chips and addresses in nearby text aren't read; add them if a site needs it.
 */
export function fixedAccount(): string | undefined {
  if (!document.querySelector('input[type="password"]')) return undefined;
  for (const input of document.querySelectorAll("input")) {
    const value = input.value.trim();
    if (!value) continue;
    const hint = `${input.name} ${input.id} ${input.autocomplete}`.toLowerCase();
    const holdsAccount = input.type === "email" || /user|email|login|account/.test(hint);
    if (holdsAccount && (input.type === "hidden" || input.readOnly || input.disabled)) return value;
  }
  return undefined;
}
