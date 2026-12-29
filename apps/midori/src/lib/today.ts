import { useEffect, useState } from "react";
import { todayIso } from "@mid/ui";

export function useToday(): string {
  const [today, setToday] = useState(todayIso);
  useEffect(() => {
    let timer = 0;
    const check = () => {
      setToday(todayIso());
      clearTimeout(timer);
      timer = window.setTimeout(check, new Date().setHours(24, 0, 1, 0) - Date.now());
    };
    check();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  return today;
}
