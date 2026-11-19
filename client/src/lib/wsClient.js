const listeners = new Map(); // type -> Set<callback>
let socket = null;

function connect() {
  const protocol = window.location.protocol === "https:" ? "wss" : "ws";
  socket = new WebSocket(`${protocol}://${window.location.host}/ws`);
  socket.addEventListener("message", (event) => {
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }
    const set = listeners.get(msg.type);
    if (set) for (const cb of set) cb(msg.payload, msg.ts);
  });
  socket.addEventListener("close", () => {
    setTimeout(connect, 2000);
  });
}

export function subscribe(type, callback) {
  if (!socket) connect();
  if (!listeners.has(type)) listeners.set(type, new Set());
  listeners.get(type).add(callback);
  return () => listeners.get(type)?.delete(callback);
}
