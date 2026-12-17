// The command line: prints the reply as JSON on stdout, exit 0 when ok, 1 otherwise.

import { parseArgs } from "node:util";
import { type Call, clearToken, type Reply, writeToken } from "./client.ts";
import { logins, passkey, signIn, withProfile } from "./signin.ts";

export interface CliDeps {
  call: Call;
  tokenFile: string;
  readStdin(): Promise<string>;
  out(text: string): void;
}

const USAGE = `usage: bp-agent <command>
  status | tabs [--profile P]
  logins   --origin O [--tab ID] [--profile P]
  sign-in  --origin O [--username U] [--choice C] [--tab ID] [--profile P]
  passkey  --origin O [--tab ID] [--profile P]   (then click the site's passkey button within 2 minutes)
  token set (reads the token from stdin) | token clear
  mcp | install | uninstall [--dry-run] | host`;

const options = {
  origin: { type: "string" },
  tab: { type: "string" },
  profile: { type: "string" },
  username: { type: "string" },
  choice: { type: "string" },
} as const;

/** Runs one command and returns the process exit code. */
export async function runCli(argv: string[], deps: CliDeps): Promise<number> {
  const print = (r: Reply): number => {
    deps.out(`${JSON.stringify(r)}\n`);
    return r.ok ? 0 : 1;
  };
  const [command, ...rest] = argv;
  if (command === "token") {
    if (rest[0] === "clear") {
      clearToken(deps.tokenFile);
      return print({ ok: true });
    }
    if (rest[0] === "set") {
      const token = (await deps.readStdin()).trim();
      if (!token) return print({ ok: false, error: "empty_token" });
      writeToken(deps.tokenFile, token);
      return print({ ok: true });
    }
    return print({ ok: false, error: "bad_request" });
  }
  let values: ReturnType<typeof parseArgs<{ options: typeof options }>>["values"];
  try {
    values = parseArgs({ args: rest, options, allowPositionals: false }).values;
  } catch {
    deps.out(`${USAGE}\n`);
    return 1;
  }
  const tabId = values.tab === undefined ? undefined : Number(values.tab);
  if (tabId !== undefined && !Number.isInteger(tabId)) return print({ ok: false, error: "bad_request" });
  const { origin, profile } = values;
  const needOrigin = (run: (origin: string) => Promise<Reply>) =>
    origin === undefined ? print({ ok: false, error: "bad_request" }) : run(origin).then(print);

  switch (command) {
    case "status":
    case "tabs":
      return print(await deps.call(withProfile({ op: command }, profile)));
    case "logins":
      return needOrigin((o) => logins(deps.call, { origin: o, profile, tabId }));
    case "passkey":
      return needOrigin((o) => passkey(deps.call, { origin: o, profile, tabId }));
    case "sign-in":
      return needOrigin((o) =>
        signIn(deps.call, { origin: o, profile, tabId, username: values.username, choice: values.choice }),
      );
    default:
      deps.out(`${USAGE}\n`);
      return 1;
  }
}
