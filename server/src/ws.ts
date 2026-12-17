import WebSocket from "ws";

import { Event, EventType } from "../../interfaces/api";

export function sendEvent(
  ws: WebSocket,
  eventType: EventType,
  data: any = null,
): void {
  const event: Event = {
    type: eventType,
    data: data,
  };

  if (!ws) return;
  ws.send(JSON.stringify(event));
}

export function sendMessageAndWait(ws: WebSocket, eventToSend: EventType, eventToWaitFor: EventType, message: any): Promise<any> {
  return new Promise((resolve, reject) => {
    if (ws?.readyState !== WebSocket.OPEN) {
      reject(new Error(`WebSocket not open; cannot send "${eventToSend}"`));
      return;
    }

    const cleanup = () => {
      ws.off('message', handleMessage);
      ws.off('close', handleClose);
    };

    const handleMessage = (data: any) => {
      try {
        const parsed = JSON.parse(data.toString());
        if (parsed?.type === eventToWaitFor) {
          cleanup();
          resolve(parsed.data);
        }
      } catch (e) {
        // Ignore parse errors
        console.error(`Error parsing message while waiting for WS response for "${eventToWaitFor}" event after sending "${eventToSend}"`, e);
      }
    };

    // Wait for the user's response for as long as they stay connected, rather
    // than a fixed timeout, so a slow decision isn't silently skipped.
    const handleClose = () => {
      cleanup();
      reject(new Error(`WebSocket closed while waiting for "${eventToWaitFor}" event after sending "${eventToSend}"`));
    };

    ws.on('message', handleMessage);
    ws.on('close', handleClose);

    sendEvent(ws, eventToSend, message);
  });
}
