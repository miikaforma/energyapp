"use client";
import { useEffect } from "react";
import { useSession } from "next-auth/react";
import { api } from "@energyapp/trpc/react";
import { currentSubscription, keysOf } from "./push-subscription";

/**
 * Keeps this browser's push subscription registered for the signed-in user
 * (it can change when the browser renews it, or when someone else signs in).
 * Turning push on happens on Asetukset → Ilmoitukset, not on every page load.
 */
export default function PushSubscriber() {
  const { status } = useSession();
  const { mutate } = api.notification.subscribe.useMutation();

  useEffect(() => {
    if (status !== "authenticated" || typeof Notification === "undefined" || Notification.permission !== "granted") return;
    void currentSubscription()
      .then((subscription) => {
        if (subscription) mutate(keysOf(subscription));
      })
      .catch(() => undefined);
  }, [status, mutate]);

  return null;
}
