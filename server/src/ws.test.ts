import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import WebSocket from "ws";

import { EventType } from "../../interfaces/api";
import { sendMessageAndWait } from "./ws";

function fakeSocket(readyState: number = WebSocket.OPEN) {
  const ws = Object.assign(new EventEmitter(), {
    readyState,
    sent: [] as string[],
    send(data: string) {
      ws.sent.push(data);
    },
  });
  return ws;
}

const reply = (type: EventType, data: unknown) =>
  Buffer.from(JSON.stringify({ type, data }));

test("waits for the response without a time limit", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const ws = fakeSocket();

  const response = sendMessageAndWait(
    ws as unknown as WebSocket,
    EventType.SyncConfirm,
    EventType.SyncPhotoConfirm,
    { contactName: "Alice" }
  );
  t.mock.timers.tick(10 * 60 * 1000);
  ws.emit("message", reply(EventType.SyncPhotoConfirm, { accept: true }));

  assert.deepEqual(await response, { accept: true });
  assert.equal(ws.sent.length, 1);
  assert.equal(ws.listenerCount("message"), 0);
  assert.equal(ws.listenerCount("close"), 0);
});

test("rejects when the socket closes before a response", async () => {
  const ws = fakeSocket();

  const response = sendMessageAndWait(
    ws as unknown as WebSocket,
    EventType.SyncConfirm,
    EventType.SyncPhotoConfirm,
    {}
  );
  ws.emit("close");

  await assert.rejects(response, /closed/);
  assert.equal(ws.listenerCount("message"), 0);
});

test("rejects immediately when the socket is not open", async () => {
  const ws = fakeSocket(WebSocket.CLOSED);

  await assert.rejects(
    sendMessageAndWait(
      ws as unknown as WebSocket,
      EventType.SyncConfirm,
      EventType.SyncPhotoConfirm,
      {}
    ),
    /not open/
  );
  assert.equal(ws.sent.length, 0);
});
