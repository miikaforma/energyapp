-- When the admins were last told that a Datahub account needs a login (#52):
-- set with the first notice, moved on each daily reminder, cleared with
-- "loginRequiredAt" once a fetch works again.
ALTER TABLE "datahubAccount" ADD COLUMN "loginNotifiedAt" TIMESTAMP(3);
