import { createServer, type Server, type Socket } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Config } from "@kash/core";
import { deliverInvite, deliverResetLink } from "@/server/mailer";

/** A tiny SMTP server: records the auth line and the message body of each delivery. */
interface Received {
  auth: string | null;
  from: string;
  to: string[];
  data: string;
}
const received: Received[] = [];
let server: Server;
let port = 0;

function handle(socket: Socket) {
  let cur: Received = { auth: null, from: "", to: [], data: "" };
  let inData = false;
  let buf = "";
  const send = (line: string) => socket.write(`${line}\r\n`);
  send("220 fake ESMTP");
  socket.on("data", chunk => {
    buf += chunk.toString("utf8");
    let i: number;
    while ((i = buf.indexOf("\r\n")) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 2);
      if (inData) {
        if (line === ".") {
          inData = false;
          received.push(cur);
          cur = { auth: null, from: "", to: [], data: "" };
          send("250 queued");
        } else cur.data += `${line}\n`;
        continue;
      }
      const cmd = line.toUpperCase();
      if (cmd.startsWith("EHLO") || cmd.startsWith("HELO")) {
        socket.write("250-fake\r\n250-AUTH PLAIN\r\n250 OK\r\n");
      } else if (cmd.startsWith("AUTH PLAIN")) {
        cur.auth = Buffer.from(line.split(" ")[2] ?? "", "base64")
          .toString("utf8")
          .replaceAll("\0", "|");
        send("235 ok");
      } else if (cmd.startsWith("MAIL FROM:")) {
        cur.from = line.slice(10).replace(/[<>\s]/g, "");
        send("250 ok");
      } else if (cmd.startsWith("RCPT TO:")) {
        cur.to.push(line.slice(8).replace(/[<>\s]/g, ""));
        send("250 ok");
      } else if (cmd === "DATA") {
        inData = true;
        send("354 go");
      } else if (cmd === "QUIT") {
        send("221 bye");
        socket.end();
      } else send("250 ok");
    }
  });
}

beforeAll(async () => {
  server = createServer(handle);
  await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
  port = (server.address() as { port: number }).port;
});
afterAll(() => new Promise<void>(r => server.close(() => r())));

const config = () =>
  ({
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: port,
    SMTP_USER: "mailer",
    SMTP_PASSWORD: "s3cret",
    SMTP_FROM: "Kash <kash@example.test>",
  }) as unknown as Config;

describe("SMTP delivery through nodemailer (M2 gap, M4-API-9)", () => {
  it("emails a password-reset link with the configured sender and credentials", async () => {
    received.length = 0;
    await deliverResetLink(
      config(),
      "pat@example.test",
      "http://localhost:3000/reset-password?token=abc",
    );
    expect(received).toHaveLength(1);
    const m = received[0]!;
    expect(m.to).toEqual(["pat@example.test"]);
    expect(m.from).toBe("kash@example.test");
    expect(m.auth).toBe("|mailer|s3cret");
    expect(m.data).toContain("Subject: Reset your Kash password");
    expect(m.data).toContain("reset-password?token=abc");
  });

  it("emails an invite with the link, inviter, budget and role", async () => {
    received.length = 0;
    await deliverInvite(config(), {
      to: "sam@example.test",
      inviterName: "Alex",
      budgetName: "Household",
      role: "editor",
      url: "http://localhost:3000/invite/tok123",
    });
    expect(received).toHaveLength(1);
    const m = received[0]!;
    expect(m.to).toEqual(["sam@example.test"]);
    expect(m.data).toContain("invite/tok123");
    expect(m.data).toContain("Household");
    expect(m.data).toContain("editor");
  });

  it("rejects when the server is unreachable, so callers can report emailSent=false", async () => {
    const bad = { ...config(), SMTP_PORT: 1 } as unknown as Config;
    await expect(
      deliverInvite(bad, {
        to: "x@example.test",
        inviterName: "A",
        budgetName: "B",
        role: "viewer",
        url: "http://localhost/invite/t",
      }),
    ).rejects.toThrow();
  });
});
