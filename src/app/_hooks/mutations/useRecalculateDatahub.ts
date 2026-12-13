import { api } from "@energyapp/trpc/react";
import { TRPCClientError } from "@trpc/client";
import toast from "react-hot-toast";

import { showDatahubResults } from "./datahubResultToast";

const useRecalculateDatahub = () => {
    const utils = api.useUtils();

    return api.fingrid.recalculateWithContract.useMutation({
        onSuccess: (results) => {
            void utils.wattivahti.getConsumptions.invalidate();
            void utils.wattivahti.getProductions.invalidate();
            showDatahubResults(results);
        },
        onError: (err: unknown) => {
            if (err instanceof TRPCClientError) {
                toast.error('Virhe päivittäessä kulutuksia. Yritä myöhemmin uudelleen.');
            }
        },
    });
}

export default useRecalculateDatahub
