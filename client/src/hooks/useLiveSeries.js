import { useEffect, useRef, useState } from "react";
import { subscribe } from "../lib/wsClient";

// Fetches history from `endpoint`, then appends live records pushed under
// `wsType` over the websocket, keeping at most `limit` most-recent entries.
//
// `limit` has to go to the server as well as capping the client array: every
// history route applies its own much smaller default when the query string
// omits it, so a panel asking for 200k records was silently charting only the
// newest few thousand.
export function useLiveSeries(endpoint, wsType, limit = 500) {
  const [data, setData] = useState([]);
  const limitRef = useRef(limit);
  limitRef.current = limit;

  useEffect(() => {
    let cancelled = false;
    const url = `${endpoint}${endpoint.includes("?") ? "&" : "?"}limit=${limit}`;
    fetch(url)
      .then((res) => res.json())
      .then((initial) => {
        if (!cancelled) setData(Array.isArray(initial) ? initial : []);
      })
      .catch(() => {});
    const unsubscribe = subscribe(wsType, (payload) => {
      setData((prev) => [...prev, payload].slice(-limitRef.current));
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [endpoint, wsType, limit]);

  return data;
}
