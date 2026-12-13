import { api } from "@energyapp/trpc/react";
import { TRPCClientError } from "@trpc/client";
import toast from "react-hot-toast";

const onError = (message: string) => (err: unknown) => {
  if (err instanceof TRPCClientError) toast.error(message);
};

export const useHouseholdMe = () =>
  api.household.me.useQuery(undefined, { onError: onError("Virhe haettaessa käyttäjän tietoja.") });

export const useHouseholds = () =>
  api.household.list.useQuery(undefined, { onError: onError("Virhe haettaessa kotitalouksia.") });

export const useHousehold = (id: number) =>
  api.household.get.useQuery({ id }, {
    enabled: Number.isInteger(id),
    retry: false,
    onError: onError("Kotitaloutta ei löytynyt tai sinulla ei ole siihen pääsyä."),
  });

export const useAdminHouseholds = (enabled = true) =>
  api.admin.households.useQuery(undefined, { enabled, onError: onError("Virhe haettaessa kotitalouksia.") });

export const useUnassignedShellys = (enabled = true) =>
  api.admin.unassignedShellys.useQuery(undefined, { enabled, onError: onError("Virhe haettaessa laitteita.") });

export const useDatahubAccounts = (enabled = true) =>
  api.admin.datahubAccounts.useQuery(undefined, { enabled, onError: onError("Virhe haettaessa Datahub-tilejä.") });

export const useDatahubMeteringPoints = (enabled = true) =>
  api.admin.datahubMeteringPoints.useQuery(undefined, { enabled, onError: onError("Virhe haettaessa mittapaikkoja.") });

export const useCredentials = (householdId: number, enabled = true) =>
  api.credential.list.useQuery({ householdId }, { enabled, onError: onError("Virhe haettaessa MELCloud-tilejä.") });

/** Asks MELCloud for the account's devices; only fetched while the picker is open. */
export const useMelcloudAccountDevices = (credentialId: number, enabled: boolean) =>
  api.credential.accountDevices.useQuery({ credentialId }, { enabled, retry: false, staleTime: 60_000 });

export const useDatahubSync = (householdId: number, enabled = true) =>
  api.datahubSync.get.useQuery({ householdId }, { enabled, onError: onError("Virhe haettaessa Datahub-haun asetuksia.") });
