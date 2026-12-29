-- Devices and groups each user has hidden on the Shelly timing page (Spot-ajastus).
CREATE TABLE "shellyScheduleHidden" (
    "userId" TEXT NOT NULL,
    "itemType" TEXT NOT NULL,
    "itemKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "shellyScheduleHidden_pkey" PRIMARY KEY ("userId", "itemType", "itemKey"),
    CONSTRAINT "shellyScheduleHidden_itemType_check" CHECK ("itemType" IN ('DEVICE', 'GROUP')),
    CONSTRAINT "shellyScheduleHidden_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
