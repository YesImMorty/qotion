import { IncomingMessage, MessageType, type WebSocketLike } from "@hocuspocus/server";
import { DOC_NODE_SINCE, DOC_SCHEMA_VERSION } from "@tn/core/contracts";
import { messageYjsSyncStep1 } from "y-protocols/sync";
import * as Y from "yjs";

/**
 * Read-only is not enough for an outdated editor: it deletes nodes it does not know from its local copy of the page,
 * and that deletion syncs once the tab is reloaded with the new editor. So page content that holds such a node is
 * never sent to it; the read-only notice still is.
 */
export function socketForEditor(socket: WebSocketLike, editorSchemaVersion: number): WebSocketLike {
  if (editorSchemaVersion >= DOC_SCHEMA_VERSION) return socket;
  return {
    get readyState() {
      return socket.readyState;
    },
    close: (code, reason) => socket.close(code, reason),
    send: (data) => {
      if (!(data instanceof Uint8Array) || !carriesNewerNode(data, editorSchemaVersion)) socket.send(data);
    },
  };
}

function carriesNewerNode(frame: Uint8Array, editorSchemaVersion: number): boolean {
  const message = new IncomingMessage(frame);
  message.readVarString(); // the document's name
  const type: MessageType = message.readVarUint();
  if (type !== MessageType.Sync && type !== MessageType.SyncReply) return false;
  if (message.readVarUint() === messageYjsSyncStep1) return false;
  return Y.decodeUpdate(message.readVarUint8Array()).structs.some((struct) => {
    const node = struct instanceof Y.Item && struct.content instanceof Y.ContentType ? struct.content.type : null;
    return node instanceof Y.XmlElement && (DOC_NODE_SINCE.get(node.nodeName) ?? 0) > editorSchemaVersion;
  });
}
