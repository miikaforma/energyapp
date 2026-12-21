import { getServerAuthSession } from "@energyapp/server/auth";
import { type ReactNode } from "react";
import SettingsNavigation from "../_components/Navigation/settings-navigation";
import { api } from "@energyapp/trpc/server";

export const metadata = {
  title: "Asetukset",
  description: "Täältä voit muuttaa sovelluksessa käytettäviä asetuksia.",
  // other metadata...
};

export default async function SettingsLayout({
  children, // will be a page or nested layout
}: {
  children: ReactNode;
}) {
  const session = await getServerAuthSession();
  const me = session ? await api.household.me.query().catch(() => null) : null;

  return (
    <main className="flex min-h-screen-nhf flex-col items-center justify-center app-main-background text-white">
      <div className="container flex flex-col items-center justify-center gap-2 px-4 pt-4 pb-6 sm:py-10 ">
        <div className="text-center">
          <SettingsNavigation hasSession={Boolean(session)} isInstanceAdmin={me?.isInstanceAdmin ?? false} />
        </div>
        {children}
      </div>
    </main>
  );
}
