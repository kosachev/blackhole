import { afterEach, describe, expect, test } from "bun:test";

import type { TCPSocketListener } from "bun";

import { encodeImapUtf7, ImapClient } from "../../src/mail/imap.lib";

type MockImapState = {
  commands: string[];
  appended: { mailbox: string; flags: string; payload: Buffer }[];
  rejectLogin?: boolean;
  rejectAppend?: string;
};

type ConnState = {
  buf: Buffer;
  pendingAppend?: { tag: string; mailbox: string; flags: string; expectedBytes: number };
};

function startMockImapServer(options: { rejectLogin?: boolean; rejectAppend?: string } = {}) {
  const state: MockImapState = {
    commands: [],
    appended: [],
    ...options,
  };

  const server = Bun.listen<ConnState>({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      open(socket) {
        socket.data = { buf: Buffer.alloc(0) };
        socket.write("* OK [CAPABILITY IMAP4rev1] Mock IMAP ready\r\n");
      },
      data(socket, chunk) {
        socket.data.buf = Buffer.concat([socket.data.buf, Buffer.from(chunk)]);

        while (true) {
          const pending = socket.data.pendingAppend;
          if (pending) {
            // Wait for literal payload + trailing CRLF
            if (socket.data.buf.byteLength < pending.expectedBytes + 2) return;
            const payload = socket.data.buf.subarray(0, pending.expectedBytes);
            socket.data.buf = socket.data.buf.subarray(pending.expectedBytes + 2);
            socket.data.pendingAppend = undefined;
            state.appended.push({ mailbox: pending.mailbox, flags: pending.flags, payload });
            socket.write(`${pending.tag} OK APPEND completed\r\n`);
            continue;
          }

          const lineEnd = socket.data.buf.indexOf("\r\n");
          if (lineEnd === -1) return;
          const line = socket.data.buf.subarray(0, lineEnd).toString("utf8");
          socket.data.buf = socket.data.buf.subarray(lineEnd + 2);
          state.commands.push(line);

          const [tag, cmd] = line.split(" ");
          if (cmd === "LOGIN") {
            if (state.rejectLogin) {
              socket.write(`${tag} NO Authentication failed\r\n`);
            } else {
              socket.write(`${tag} OK LOGIN completed\r\n`);
            }
          } else if (cmd === "APPEND") {
            if (state.rejectAppend) {
              socket.write(`${tag} ${state.rejectAppend}\r\n`);
              continue;
            }
            const match = line.match(/^(\S+) APPEND "([^"]+)"(?: \(([^)]*)\))? \{(\d+)\}$/);
            if (!match) {
              socket.write(`${tag} BAD Invalid APPEND syntax\r\n`);
              continue;
            }
            socket.data.pendingAppend = {
              tag: match[1],
              mailbox: match[2],
              flags: match[3] ?? "",
              expectedBytes: Number(match[4]),
            };
            socket.write("+ Ready for literal data\r\n");
          } else if (cmd === "LOGOUT") {
            socket.write("* BYE Mock server logging out\r\n");
            socket.write(`${tag} OK LOGOUT completed\r\n`);
            socket.end();
          } else {
            socket.write(`${tag} BAD Unknown command\r\n`);
          }
        }
      },
    },
  });

  return { server, state };
}

describe("encodeImapUtf7", () => {
  test("keeps printable ASCII unchanged and escapes ampersand", () => {
    expect(encodeImapUtf7("Sent")).toBe("Sent");
    expect(encodeImapUtf7("INBOX/Sent")).toBe("INBOX/Sent");
    expect(encodeImapUtf7("Sent & Drafts")).toBe("Sent &- Drafts");
  });

  test("encodes Cyrillic and RFC 3501 Unicode mailbox names to modified UTF-7", () => {
    expect(encodeImapUtf7("Отправленные")).toBe("&BB4EQgQ,BEAEMAQyBDsENQQ9BD0ESwQ1-");
    expect(encodeImapUtf7("INBOX/Отправленные")).toBe("INBOX/&BB4EQgQ,BEAEMAQyBDsENQQ9BD0ESwQ1-");
    expect(encodeImapUtf7("Черновики & Спам")).toBe("&BCcENQRABD0EPgQyBDgEOgQ4- &- &BCEEPwQwBDw-");
    expect(encodeImapUtf7("~peter/mail/日本語/台北")).toBe("~peter/mail/&ZeVnLIqe-/&U,BTFw-");
  });
});

describe("ImapClient", () => {
  const servers: TCPSocketListener<ConnState>[] = [];

  afterEach(() => {
    while (servers.length > 0) {
      servers.pop()!.stop(true);
    }
  });

  test("connects, logs in with escaped credentials, appends to Cyrillic folder, and logs out", async () => {
    const { server, state } = startMockImapServer();
    servers.push(server);

    const client = new ImapClient({
      host: "127.0.0.1",
      port: server.port,
      secure: false,
      user: "shop@example.test",
      pass: 'p@ss"w\\rd',
    });

    await client.connect();
    expect(client.usable).toBe(true);

    const mime = Buffer.from("From: shop@example.test\r\nSubject: Test\r\n\r\nПривет мир!\r\n", "utf8");
    await client.append("Отправленные", mime, ["\\Seen"]);

    expect(state.commands[0]).toBe('A1 LOGIN "shop@example.test" "p@ss\\"w\\\\rd"');
    expect(state.appended).toHaveLength(1);
    expect(state.appended[0].mailbox).toBe("&BB4EQgQ,BEAEMAQyBDsENQQ9BD0ESwQ1-");
    expect(state.appended[0].flags).toBe("\\Seen");
    expect(state.appended[0].payload.equals(mime)).toBe(true);

    await client.logout();
    expect(client.usable).toBe(false);
    expect(state.commands[state.commands.length - 1]).toBe("A3 LOGOUT");
  });

  test("serializes concurrent appends and handles large payloads", async () => {
    const { server, state } = startMockImapServer();
    servers.push(server);

    const client = new ImapClient({
      host: "127.0.0.1",
      port: server.port,
      secure: false,
      user: "shop@example.test",
      pass: "secret",
    });

    await client.connect();
    const first = Buffer.from("Subject: First\r\n\r\n" + "A".repeat(120_000), "utf8");
    const second = Buffer.from("Subject: Second\r\n\r\n" + "Б".repeat(40_000), "utf8");

    await Promise.all([client.append("Sent", first, ["\\Seen"]), client.append("Sent", second, ["\\Seen"])]);

    expect(state.appended).toHaveLength(2);
    expect(state.appended[0].payload.equals(first)).toBe(true);
    expect(state.appended[1].payload.equals(second)).toBe(true);

    await client.logout();
  });

  test("rejects on LOGIN failure and APPEND NO response", async () => {
    const authServer = startMockImapServer({ rejectLogin: true });
    servers.push(authServer.server);

    const badAuth = new ImapClient({
      host: "127.0.0.1",
      port: authServer.server.port,
      secure: false,
      user: "shop@example.test",
      pass: "wrong",
    });
    await expect(badAuth.connect()).rejects.toThrow("IMAP LOGIN failed");
    expect(badAuth.usable).toBe(false);

    const appendServer = startMockImapServer({ rejectAppend: "NO [TRYCREATE] Mailbox does not exist" });
    servers.push(appendServer.server);

    const client = new ImapClient({
      host: "127.0.0.1",
      port: appendServer.server.port,
      secure: false,
      user: "shop@example.test",
      pass: "ok",
    });
    await client.connect();
    await expect(client.append("Missing", Buffer.from("test"), ["\\Seen"])).rejects.toThrow("TRYCREATE");
    await client.logout();
  });

  test("notifies onClose and marks unusable when server drops connection", async () => {
    const { server } = startMockImapServer();
    servers.push(server);
    let closed = false;

    const client = new ImapClient({
      host: "127.0.0.1",
      port: server.port,
      secure: false,
      user: "shop@example.test",
      pass: "ok",
      onClose: () => {
        closed = true;
      },
    });

    await client.connect();
    expect(client.usable).toBe(true);
    server.stop(true);
    await Bun.sleep(50);

    expect(closed).toBe(true);
    expect(client.usable).toBe(false);
  });
});
