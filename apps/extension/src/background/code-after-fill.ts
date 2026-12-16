// The setting copyCodeAfterFill: once a login's password is filled, its verification code (if the
// login has one) goes on the clipboard, cleared in a while like any copy. Never fills on page load.

export interface CodeAfterFillDeps {
  enabled(): Promise<boolean>;
  /** The verification code of the login `username` (macOS may ask for Touch ID); undefined if it has none. */
  code(tabId: number, username: string): Promise<string | undefined>;
  /** Copies it and has it cleared later; false where it can't be cleared. */
  copy(text: string): Promise<boolean>;
}

/** The code saved for `username`: never another login's, which would be another account's code. */
export function codeOf<T extends { username: string }>(codes: readonly T[], username: string): T | undefined {
  return codes.find((code) => code.username === username);
}

/** Whether a code was copied. Never throws: a login filled is a login filled. */
export async function copyCodeAfterFill(deps: CodeAfterFillDeps, tabId: number, username: string): Promise<boolean> {
  try {
    if (!(await deps.enabled())) return false;
    const code = await deps.code(tabId, username);
    return code !== undefined && (await deps.copy(code));
  } catch {
    return false;
  }
}
