// The setting copyCodeAfterFill: once a login's password is filled, its verification code (if the
// login has one) goes on the clipboard, cleared in a while like any copy. Never fills on page load.

export interface CodeAfterFillDeps {
  enabled(): Promise<boolean>;
  /** The tab's verification code (macOS may ask for Touch ID); undefined if its login has none. */
  code(tabId: number): Promise<string | undefined>;
  /** Copies it and has it cleared later; false where it can't be cleared. */
  copy(text: string): Promise<boolean>;
}

/** Whether a code was copied. Never throws: a login filled is a login filled. */
export async function copyCodeAfterFill(deps: CodeAfterFillDeps, tabId: number): Promise<boolean> {
  try {
    if (!(await deps.enabled())) return false;
    const code = await deps.code(tabId);
    return code !== undefined && (await deps.copy(code));
  } catch {
    return false;
  }
}
