import { randomBytes, randomUUID } from "node:crypto";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import { DOC_FRAGMENT, DOC_SCHEMA_VERSION, PageLockSource, PageLockState, type PageLockEnvelope, type PageLockBody } from "@tn/core/contracts";
import type pg from "pg";
import WebSocket from "ws";
import * as Y from "yjs";
import { blocksToYDoc } from "../../src/modules/content/index.ts";
import type { TestServer } from "../harness/server.ts";
import { apiJson, authHeaders, type UserSession } from "./databases.helpers.ts";

type Blocks = Parameters<typeof blocksToYDoc>[0];

/** What a browser would have encrypted; the server cannot tell the difference */
export const sealedBody = (): PageLockBody => ({
  schemaVersion: DOC_SCHEMA_VERSION,
  nonce: randomBytes(12).toString("base64"),
  ciphertext: randomBytes(200).toString("base64"),
});

export const envelope = (keyId: string = randomUUID()): PageLockEnvelope => ({
  v: 1,
  key: {
    v: 1,
    keyId,
    kdf: { name: "PBKDF2-SHA-256", iterations: 600_000, salt: randomBytes(16).toString("base64") },
    cipher: "AES-256-GCM",
    nonce: randomBytes(12).toString("base64"),
    wrappedKey: randomBytes(48).toString("base64"),
  },
  body: sealedBody(),
});

export function lockApi(server: TestServer, user: UserSession, pageId: string) {
  const path = `/api/v1/workspaces/${user.workspaceId}/pages/${pageId}`;
  const call = (method: string, suffix: string, body?: unknown) =>
    apiJson<{ error?: { code: string }; revision?: number }>(server, { method, path: `${path}${suffix}`, headers: authHeaders(user, server.origin), body });
  return {
    call,
    async source() {
      const res = await call("GET", "/lock/source");
      return PageLockSource.parse(res.data);
    },
    async state() {
      return PageLockState.parse((await call("GET", "/lock")).data);
    },
    /** Locks the page as it is now */
    async lock(sealed: PageLockEnvelope = envelope()) {
      const { base } = await this.source();
      return { envelope: sealed, res: await call("POST", "/lock", { base, envelope: sealed }) };
    },
  };
}

export type CollabClient = { doc: Y.Doc; provider: HocuspocusProvider; denied: Promise<string>; close(): void };

/** A browser tab with the page open; `doc` may already hold what an offline tab kept */
export async function openTab(server: TestServer, user: UserSession, o: { pageId: string; doc?: Y.Doc }): Promise<CollabClient> {
  const query = new URLSearchParams({ account: "0", user: user.userId, editorSchemaVersion: String(DOC_SCHEMA_VERSION) });
  class CookieWs extends WebSocket {
    constructor(address: string | URL) {
      super(address, { headers: { cookie: user.cookie, origin: server.origin } });
    }
  }
  const socket = new HocuspocusProviderWebsocket({ url: `${server.wsUrl}/collab?${query}`, WebSocketPolyfill: CookieWs, maxAttempts: 1 });
  const doc = o.doc ?? new Y.Doc();
  let settle: () => void = () => undefined;
  const settled = new Promise<void>((resolve) => (settle = resolve));
  let deny: (reason: string) => void = () => undefined;
  const denied = new Promise<string>((resolve) => (deny = resolve));
  const provider = new HocuspocusProvider({
    websocketProvider: socket,
    name: o.pageId,
    document: doc,
    token: "none",
    awareness: null,
    onSynced: () => settle(),
    onAuthenticationFailed: ({ reason }) => {
      deny(reason);
      settle();
    },
  });
  provider.attach();
  await settled;
  const close = (): void => {
    provider.destroy();
    socket.destroy();
  };
  return { doc, provider, denied, close };
}

/** Adds `blocks` at the end of the tab's document */
export function type(tab: Pick<CollabClient, "doc">, blocks: Blocks): void {
  const group = tab.doc.getXmlFragment(DOC_FRAGMENT).get(0);
  const source = blocksToYDoc(blocks).getXmlFragment(DOC_FRAGMENT).get(0);
  if (!(group instanceof Y.XmlElement) || !(source instanceof Y.XmlElement)) throw new Error("no root block group");
  group.insert(group.length, source.toArray().flatMap((node) => (node instanceof Y.XmlElement ? [node.clone()] : [])));
}

type Column = { table_schema: string; table_name: string; column_name: string };

/** Every column of every table of the app and of pg-boss that holds `marker`, as text, as bytes or as base64 */
export async function columnsWith(pool: pg.Pool, marker: string): Promise<string[]> {
  const { rows: columns } = await pool.query<Column>(
    `SELECT c.table_schema, c.table_name, c.column_name FROM information_schema.columns c
     JOIN information_schema.tables t USING (table_schema, table_name)
     WHERE c.table_schema IN ('public', 'pgboss') AND t.table_type = 'BASE TABLE'`,
  );
  const bytes = Buffer.from(marker);
  // Base64 of a text depends on where in a group of three bytes it starts; the ends of each form are cut off
  const encoded = [0, 1, 2].map((pad) => Buffer.concat([Buffer.alloc(pad), bytes]).toString("base64").slice(4, -4));
  const needles = [marker, bytes.toString("hex"), ...encoded];
  const found: string[] = [];
  for (const { table_schema, table_name, column_name } of columns) {
    const { rows } = await pool.query<{ hit: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM "${table_schema}"."${table_name}" WHERE "${column_name}"::text ILIKE ANY ($1)) AS hit`,
      [needles.map((needle) => `%${needle}%`)],
    );
    if (rows[0]?.hit === true) found.push(`${table_schema}.${table_name}.${column_name}`);
  }
  return found.sort();
}
