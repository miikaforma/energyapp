import { type ReactNode } from "react";
import MeteringPointPicker from "@energyapp/app/_components/FormItems/metering-point-picker";

export default function DatahubLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <MeteringPointPicker type="AG01" />
      {children}
    </>
  );
}
