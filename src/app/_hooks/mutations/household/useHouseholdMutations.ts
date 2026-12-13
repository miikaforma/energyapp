import { api } from "@energyapp/trpc/react";
import { TRPCClientError } from "@trpc/client";
import toast from "react-hot-toast";

// Mutations for households, members, data sources and grants. Errors show the
// server's (Finnish) message; every success refreshes the household data.

const useRefresh = () => {
  const utils = api.useUtils();
  return () => {
    void utils.household.invalidate();
    void utils.admin.invalidate();
  };
};

const handlers = (refresh: () => void, success: string) => ({
  onSuccess: () => {
    toast.success(success);
    refresh();
  },
  onError: (err: unknown) => {
    toast.error(err instanceof TRPCClientError ? err.message : "Tallennus epäonnistui. Yritä uudelleen.");
  },
});

export const useCreateHousehold = () => api.household.create.useMutation(handlers(useRefresh(), "Kotitalous luotu"));
export const useRenameHousehold = () => api.household.rename.useMutation(handlers(useRefresh(), "Nimi tallennettu"));
export const useDeleteHousehold = () => api.household.delete.useMutation(handlers(useRefresh(), "Kotitalous poistettu"));

export const useAddMember = () => api.household.addMember.useMutation(handlers(useRefresh(), "Jäsen lisätty"));
export const useSetMemberRole = () => api.household.setMemberRole.useMutation(handlers(useRefresh(), "Rooli tallennettu"));
export const useRemoveMember = () => api.household.removeMember.useMutation(handlers(useRefresh(), "Jäsen poistettu"));

export const useRenameSource = () => api.household.renameSource.useMutation(handlers(useRefresh(), "Nimi tallennettu"));
export const useSetRestricted = () => api.household.setRestricted.useMutation(handlers(useRefresh(), "Näkyvyys tallennettu"));
export const useSetSourceActive = () => api.household.setSourceActive.useMutation(handlers(useRefresh(), "Tila tallennettu"));
export const useMoveSource = () => api.household.moveSource.useMutation(handlers(useRefresh(), "Tietolähde siirretty"));
export const useSetGrant = () => api.household.setGrant.useMutation(handlers(useRefresh(), "Käyttöoikeus tallennettu"));
export const useRemoveGrant = () => api.household.removeGrant.useMutation(handlers(useRefresh(), "Käyttöoikeus poistettu"));

export const useAdminCreateHousehold = () => api.admin.createHousehold.useMutation(handlers(useRefresh(), "Kotitalous luotu"));
export const useAdminSetOwner = () => api.admin.setOwner.useMutation(handlers(useRefresh(), "Omistaja lisätty"));
export const useAssignShelly = () => api.admin.assignShelly.useMutation(handlers(useRefresh(), "Laite lisätty kotitalouteen"));

// Datahub accounts also show on the metering point list (contract router).
const useRefreshDatahub = () => {
  const utils = api.useUtils();
  return () => {
    void utils.admin.invalidate();
    void utils.contract.getMeteringPoints.invalidate();
  };
};

export const useCreateDatahubAccount = () => api.admin.createDatahubAccount.useMutation(handlers(useRefreshDatahub(), "Datahub-tili lisätty"));
export const useUpdateDatahubAccount = () => api.admin.updateDatahubAccount.useMutation(handlers(useRefreshDatahub(), "Datahub-tili tallennettu"));
export const useDeleteDatahubAccount = () => api.admin.deleteDatahubAccount.useMutation(handlers(useRefreshDatahub(), "Datahub-tili poistettu"));
export const useLinkDatahubAccount = () => api.admin.linkDatahubAccount.useMutation(handlers(useRefreshDatahub(), "Mittapaikan Datahub-tili tallennettu"));

const useRefreshCredentials = () => {
  const utils = api.useUtils();
  return () => {
    void utils.credential.invalidate();
    void utils.household.invalidate();
    void utils.melCloud.invalidate();
  };
};

// connectMelcloud shows its result (the device list) instead of a toast.
export const useConnectMelcloud = () =>
  api.credential.connectMelcloud.useMutation({ onSuccess: useRefreshCredentials(), onError: handlers(() => undefined, "").onError });
export const useAddMelcloudDevices = () => api.credential.addMelcloudDevices.useMutation(handlers(useRefreshCredentials(), "Laitteet lisätty"));
export const useUpdateCredentialPassword = () => api.credential.updatePassword.useMutation(handlers(useRefreshCredentials(), "Salasana tallennettu"));
export const useRemoveCredential = () => api.credential.remove.useMutation(handlers(useRefreshCredentials(), "MELCloud-tili poistettu"));

const useRefreshDatahubSync = () => {
  const utils = api.useUtils();
  return () => void utils.datahubSync.invalidate();
};

export const useSetDatahubSync = () => api.datahubSync.set.useMutation(handlers(useRefreshDatahubSync(), "Datahub-haun asetukset tallennettu"));
