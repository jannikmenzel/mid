import { useCallback, useRef } from "react";
import { dataChanged, errorMessage, useToast } from "@mid/ui";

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
