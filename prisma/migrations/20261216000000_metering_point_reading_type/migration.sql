-- Datahub reading type per metering point: BN01 measured, BN02 netted. Netted
-- readings exist only for sites that also produce, so new points default to
-- measured. Existing points were all fetched as netted, so they keep that.

CREATE TYPE "readingType" AS ENUM ('BN01', 'BN02');

ALTER TABLE "meteringPoint" ADD COLUMN "reading_type" "readingType" NOT NULL DEFAULT 'BN01';

UPDATE "meteringPoint" SET "reading_type" = 'BN02';
