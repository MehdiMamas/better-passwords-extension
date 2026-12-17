// Agent sign-in's settings (docs/agent-sign-in.md): the switch, the local programs allowed to ask,
// the exact sites each may sign in on, and what they did. A token is shown once, when it's made.
// shortcut: English only; move the strings to _locales before offering this page upstream.
import "./style.css";
import type { AgentView } from "@/src/background/agent-bridge.ts";
import { send } from "@/src/messages.ts";
import { h } from "@/src/ui/h.ts";

const page = document.getElementById("page") as HTMLElement;
let shownToken: { id: string; token: string } | undefined;

function hostLine(host: AgentView["host"]): HTMLElement {
  if (host === "connected") return h("p", { class: "ok", textContent: "Connected to the agent program." });
  if (host === "off") return h("p", { textContent: "Off: nothing listens for agents." });
  if (host === "connecting") return h("p", { textContent: "Connecting to the agent program…" });
  return h(
    "p",
    { class: "bad" },
    `Can't reach the agent program (${host.error}). Install it with `,
    h("code", { textContent: "bp-agent install" }),
    " (see the personal release), then reload this page.",
  );
}

function clientCard(client: AgentView["clients"][number]): HTMLElement {
  const origins = h("textarea", {
    value: client.origins.join("\n"),
    placeholder: "https://github.com\nhttps://vercel.com",
    attrs: { "aria-label": `Sites ${client.name} may sign in on` },
  });
  const status = h("span", { class: "muted" });
  const save = h("button", { class: "secondary", textContent: "Save sites" });
  save.addEventListener("click", async () => {
    try {
      const saved = await send({
        type: "agent-set-origins",
        id: client.id,
        origins: origins.value.split(/\s+/).filter(Boolean),
      });
      origins.value = saved.join("\n");
      status.textContent = "Saved.";
      status.className = "ok";
    } catch (error) {
      status.textContent = (error as Error).message;
      status.className = "bad";
    }
  });
  const sitesBlock = h(
    "div",
    {},
    h("p", { textContent: "Exact sites it may sign in on, one per line (https only, no subdomains):" }),
    origins,
  );
  sitesBlock.hidden = client.allSites;
  const warning = h("p", {
    class: "bad",
    textContent:
      "On: this program may sign in anywhere you have a login, so the list above is ignored. Each fill still shows a notification.",
  });
  warning.hidden = !client.allSites;
  const permission = (key: "save" | "codes" | "passkeys" | "allSites", label: string) => {
    const box = h("input", { type: "checkbox", checked: client[key] });
    box.addEventListener("change", () => {
      void send({ type: "agent-set-permissions", id: client.id, [key]: box.checked });
      if (key === "allSites") {
        sitesBlock.hidden = box.checked;
        warning.hidden = !box.checked;
      }
    });
    return h("label", { class: "row" }, box, label);
  };
  const remove = h("button", { class: "danger", textContent: "Revoke" });
  remove.addEventListener("click", async () => {
    if (!confirm(`Revoke ${client.name}? Its token stops working at once.`)) return;
    await send({ type: "agent-remove-client", id: client.id });
    await render();
  });
  const token =
    shownToken?.id === client.id
      ? h(
          "div",
          {},
          h("p", { textContent: "Its token, shown this once. Store it for the program, then close this page:" }),
          h("div", { class: "token", textContent: shownToken.token }),
          h(
            "p",
            {},
            "Run ",
            h("code", { textContent: "bp-agent token set" }),
            " and paste it, then press Ctrl-D (Ctrl-Z then Enter on Windows).",
          ),
        )
      : null;
  return h(
    "div",
    { class: "client" },
    h(
      "div",
      { class: "row" },
      h("h2", { textContent: client.name }),
      h("span", { class: "muted", textContent: client.id }),
    ),
    token,
    permission("allSites", "Any site"),
    warning,
    sitesBlock,
    permission("save", "May add a new login after signing up there (never changes a saved one)"),
    permission("codes", "May have a verification code entered there (never sees the digits)"),
    permission(
      "passkeys",
      "May use a Bitwarden passkey there with no one at the prompt (the site's own button; each use shows a notification)",
    ),
    h("div", { class: "row" }, save, remove, status),
  );
}

function activityTable(activity: AgentView["activity"]): HTMLElement {
  if (!activity.length) return h("p", { textContent: "Nothing yet." });
  return h(
    "table",
    {},
    h("tr", {}, ...["When", "Program", "Asked", "Site", "Result"].map((t) => h("th", { textContent: t }))),
    ...activity
      .slice(0, 100)
      .map((e) =>
        h(
          "tr",
          {},
          h("td", { textContent: new Date(e.at).toLocaleString() }),
          h("td", { textContent: e.client ?? "unknown" }),
          h("td", { textContent: e.op }),
          h("td", { textContent: e.origin ?? "" }),
          h("td", { class: e.outcome === "ok" ? "ok" : "bad", textContent: e.outcome }),
        ),
      ),
  );
}

/** The personal build's own switches: Chrome's prompts, and the pairing code on Windows. */
async function personalSection(): Promise<HTMLElement> {
  const settings = await send({ type: "personal-view" });
  const toggle = (key: keyof typeof settings, label: string, detail: string) => {
    const box = h("input", { type: "checkbox", checked: settings[key] });
    box.addEventListener("change", () => void send({ type: "personal-set", settings: { [key]: box.checked } }));
    return h("div", {}, h("label", { class: "switch" }, box, label), h("p", { textContent: detail }));
  };
  return h(
    "section",
    {},
    h("h2", { textContent: "Personal build" }),
    toggle("suppressSaveBubble", 'Turn off Chrome\'s own "Save password?"', "So only Better Passwords asks to save."),
    toggle(
      "suppressAddressAutofill",
      "Turn off Chrome's own address autofill",
      "Its address list on forms stops showing.",
    ),
    toggle(
      "autoReadPin",
      "Windows: enter the pairing code by itself",
      "bp-agent reads the 6-digit code iCloud shows and enters it, also in a remote session where the code shows black. Anyone who can open this browser's popup can then pair it.",
    ),
  );
}

async function render(): Promise<void> {
  const view = await send({ type: "agent-view" });
  const toggle = h("input", { type: "checkbox", checked: view.enabled });
  toggle.addEventListener("change", async () => {
    await send({ type: "agent-set-enabled", enabled: toggle.checked });
    // the port opens or closes after the setting is saved
    setTimeout(() => void render(), 600);
  });
  const profileName = h("input", {
    type: "text",
    value: view.profile.name,
    attrs: { "aria-label": "This browser's name" },
  });
  profileName.addEventListener("change", () => void send({ type: "agent-set-profile-name", name: profileName.value }));
  const newName = h("input", {
    type: "text",
    placeholder: "Claude Code",
    attrs: { "aria-label": "New program's name" },
  });
  const add = h("button", { textContent: "Add program" });
  add.addEventListener("click", async () => {
    shownToken = await send({ type: "agent-add-client", name: newName.value });
    await render();
  });
  const clear = h("button", { class: "secondary", textContent: "Clear" });
  clear.addEventListener("click", async () => {
    await send({ type: "agent-clear-activity" });
    await render();
  });

  page.replaceChildren(
    h(
      "section",
      {},
      h("h1", { textContent: "Agent sign-in" }),
      h("p", {
        textContent:
          "Lets programs you add here (Claude Code, Codex) ask Better Passwords to sign in on a tab, on the sites you list for each. They get usernames, never a password or code. A program that can run scripts in the page can still read a password after it's filled there, so only list sites you'd trust it with.",
      }),
      h("label", { class: "switch" }, toggle, "Allow agent sign-in"),
      hostLine(view.host),
      h("div", { class: "row" }, h("span", { textContent: "This browser's name:" }), profileName),
      h("p", { class: "muted", textContent: `Profile id: ${view.profile.id}` }),
    ),
    h(
      "section",
      {},
      h("h2", { textContent: "Programs" }),
      ...view.clients.map(clientCard),
      h("div", { class: "row" }, newName, add),
    ),
    h(
      "section",
      {},
      h("div", { class: "row" }, h("h2", { textContent: "Activity" }), clear),
      activityTable(view.activity),
    ),
    await personalSection(),
  );
}

void render();
