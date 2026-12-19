"use client";

// Web push in the browser (#54): the Ilmoitukset page turns it on; the app
// keeps an existing subscription registered with the server.

export const pushSupported = () =>
  typeof window !== "undefined" && "Notification" in window && "serviceWorker" in navigator && "PushManager" in window;

/** Why push can't be used in this browser, or null if it can. Call in the browser only. */
export const pushUnavailableReason = () => {
  if (typeof window === "undefined") return null;
  // Browsers hide push (and service workers) on plain http, except localhost.
  if (!window.isSecureContext) {
    return `Ilmoitukset vaativat suojatun yhteyden (https tai localhost). Sivu on nyt avattu osoitteesta ${window.location.origin}.`;
  }
  if (!pushSupported()) return "Tämä selain ei tue ilmoituksia.";
  return null;
};

/** The service worker, or an error if it doesn't start. */
const serviceWorker = () =>
  Promise.race([
    navigator.serviceWorker.ready,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("Sovelluksen service worker ei ole käynnissä. Lataa sivu uudelleen.")), 10_000),
    ),
  ]);

export type PushKeys = { endpoint: string; p256dh: string; auth: string };

const toBase64Url = (buffer: ArrayBuffer | null) => {
  if (!buffer) return "";
  const binary = Array.from(new Uint8Array(buffer), (byte) => String.fromCharCode(byte)).join("");
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

const fromBase64Url = (value: string) => {
  const base64 = (value + "=".repeat((4 - (value.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(window.atob(base64), (char) => char.charCodeAt(0));
};

export const keysOf = (subscription: PushSubscription): PushKeys => ({
  endpoint: subscription.endpoint,
  p256dh: toBase64Url(subscription.getKey("p256dh")),
  auth: toBase64Url(subscription.getKey("auth")),
});

/** The browser's current subscription, or null. */
export const currentSubscription = async () => {
  if (!pushSupported()) return null;
  const registration = await serviceWorker();
  return registration.pushManager.getSubscription();
};

/** Asks for permission if needed and subscribes this browser. */
export const subscribeBrowser = async (vapidPublicKey: string) => {
  if (!pushSupported()) throw new Error("Tämä selain ei tue ilmoituksia");
  const permission = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
  if (permission !== "granted") throw new Error("Ilmoitukset on estetty selaimen asetuksista");
  const registration = await serviceWorker();
  const existing = await registration.pushManager.getSubscription();
  if (existing) return keysOf(existing);
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: fromBase64Url(vapidPublicKey) as BufferSource,
  });
  return keysOf(subscription);
};

/** Unsubscribes this browser; returns the endpoint it had. */
export const unsubscribeBrowser = async () => {
  const subscription = await currentSubscription();
  if (!subscription) return null;
  await subscription.unsubscribe();
  return subscription.endpoint;
};
