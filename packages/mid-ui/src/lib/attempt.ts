import { useCallback, useRef } from "react";
import { useToast } from "../components/ui";
import { errorMessage } from "./api";
import { dataChanged } from "./events";

export function useAttempt() {
  const toast = useRef(useToast());
  return useCallback(async <T,>(action: () => Promise<T>): Promise<T | undefined> => {
    try {
      const result = await action();
      dataChanged();
      return result;
    } catch (e) {
      toast.current.error(errorMessage(e));
      return undefined;
    }
  }, []);
}
