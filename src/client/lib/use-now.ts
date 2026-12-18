import { useEffect, useState } from "react";

/** The clock for relative times, ticking once a minute so "5 minutes ago" stays right between polls. */
export function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  return now;
}
