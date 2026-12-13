import { api } from "@energyapp/trpc/react";
import { TRPCClientError } from "@trpc/client";
import toast from "react-hot-toast";

const useUpsertMeteringPoint = (options?: { onSuccess?: () => void }) => {
  const utils = api.useUtils();

  return api.contract.upsertMeteringPoint.useMutation({
    onSuccess: (data) => {
      if (data?.success) {
        toast.success("Mittapaikka tallennettu");
        options?.onSuccess?.();
      }

      void utils.contract.getMeteringPoints.invalidate();
    },
    onError: (err: unknown) => {
      if (err instanceof TRPCClientError) {
        // Refusals carry a Finnish message meant for the user.
        const code = (err.data as { code?: string } | undefined)?.code;
        const known = code === "CONFLICT" || code === "FORBIDDEN" || code === "NOT_FOUND";
        toast.error(known ? err.message : "Mittapaikan tallennus epäonnistui. Yritä uudelleen.");
      }
    },
  });
};

export default useUpsertMeteringPoint;
