import { describe, expect, it } from "vitest";
import { Accounts } from "../../src/accounts/registry.ts";
import { MenuOffers, type MenuOffersDeps } from "../../src/background/menu-offers.ts";
import { DEFAULT_SETTINGS } from "../../src/messages.ts";
import { neverOffersOn, withNeverOffer, withoutNeverOffer } from "../../src/never-offer.ts";
import { MemoryAccount } from "../support/memory-account.ts";

describe("sites nothing is offered on", () => {
  it("covers the host and its subdomains, not look-alikes", () => {
    expect(neverOffersOn(["example.com"], "example.com")).toBe(true);
    expect(neverOffersOn(["example.com"], "login.Example.com")).toBe(true);
    expect(neverOffersOn(["example.com"], "badexample.com")).toBe(false);
    expect(neverOffersOn(["login.example.com"], "example.com")).toBe(false);
  });

  it("ignores case and a trailing dot, in the list and in the host", () => {
    expect(neverOffersOn(["Example.COM."], "login.example.com")).toBe(true);
    expect(neverOffersOn(["example.com"], "login.example.com.")).toBe(true);
    expect(withNeverOffer([], "Example.com.")).toEqual(["example.com"]);
  });

  it("drops entries that aren't strings instead of failing on them", () => {
    const messy = [null, 5, { host: "example.com" }, "example.com"] as unknown as string[];
    expect(neverOffersOn(messy, "login.example.com")).toBe(true);
    expect(neverOffersOn(messy, "other.org")).toBe(false);
    expect(withNeverOffer(messy, "other.org")).toEqual(["example.com", "other.org"]);
    expect(withoutNeverOffer(messy, "example.com")).toEqual([]);
  });

  it("takes a site back off with every entry that covers it", () => {
    expect(withoutNeverOffer(["example.com", "other.org"], "a.example.com")).toEqual(["other.org"]);
    expect(withNeverOffer(["example.com"], "Example.com")).toEqual(["example.com"]);
  });

  it("leaves a login field's menu out there, and offers it elsewhere", async () => {
    const account = new MemoryAccount("apple", "Apple Passwords", [], "secret");
    await account.unlock.unlock("secret");
    const accounts = new Accounts(
      [
        {
          account,
          defaults: async () => ({ lockOnScreenLock: false, touchId: false, lockAfterMinutes: 0, passkeys: true }),
        },
      ],
      { load: async () => undefined, save: async () => {}, legacy: async () => ({}) },
    );
    await accounts.ready;
    const page = "https://login.example.com/";
    let top = page;
    const offers = (neverOfferOn: string[]) =>
      new MenuOffers({
        accounts,
        memory: {},
        settings: async () => ({ ...DEFAULT_SETTINGS, neverOfferOn }),
        tabUrl: async () => new URL(page),
        topUrl: async () => new URL(top),
      } as unknown as MenuOffersDeps);
    expect((await offers(["example.com"]).forField(1, page, "login")).show).toBe("none");
    expect((await offers(["other.org"]).forField(1, page, "login")).show).toBe("logins");
    // a sign-in frame of another host inside a page the user turned suggestions off on
    top = "https://shop.example.org/";
    expect((await offers(["example.org"]).forField(1, "https://pay.bank.test/", "login")).show).toBe("none");
  });
});
