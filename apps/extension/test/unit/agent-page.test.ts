// The account a sign-in page shows as fixed, which agent sign-in won't sign in over. Made-up accounts.

import { afterEach, describe, expect, it } from "vitest";
import { fixedAccount } from "../../src/agent-page.ts";

describe("fixed account on a page", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("reads a read-only, hidden or disabled username beside a password field", () => {
    for (const attr of ["readonly", 'type="hidden"', "disabled"]) {
      document.body.innerHTML = `<input name="username" ${attr} value="alice@example.com"><input type="password">`;
      expect(fixedAccount()).toBe("alice@example.com");
    }
  });

  it("ignores an editable username, a form without a password, and unrelated hidden fields", () => {
    document.body.innerHTML = `<input name="username" value="alice"><input type="password">`;
    expect(fixedAccount()).toBeUndefined();
    document.body.innerHTML = `<input name="email" readonly value="alice@example.com">`;
    expect(fixedAccount()).toBeUndefined();
    document.body.innerHTML = `<input type="hidden" name="csrf" value="x1"><input type="password">`;
    expect(fixedAccount()).toBeUndefined();
  });
});
