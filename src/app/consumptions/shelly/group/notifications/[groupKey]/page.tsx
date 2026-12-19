import { redirect } from "next/navigation";

// Notification choices moved to Asetukset → Ilmoitukset (#54).
export default function ShellyNotificationsMoved() {
    redirect("/settings/notifications");
}
