SELECT
  x."userId",
  sa."accessId",
  sa.type,
  sa."householdId",
  max(x.level) AS level
FROM
  (
    (
      SELECT
        m."userId",
        s."accessId",
        (
          CASE
            m.role
            WHEN 'VIEWER' :: "householdRole" THEN 'VIEW' :: text
            WHEN 'MEMBER' :: "householdRole" THEN 'CONTROL' :: text
            ELSE 'MANAGE' :: text
          END
        ) :: "accessLevel" AS level
      FROM
        (
          "householdMember" m
          JOIN "serviceAccess" s ON ((s."householdId" = m."householdId"))
        )
      WHERE
        (
          (NOT s.restricted)
          OR (
            m.role = ANY (
              ARRAY ['OWNER'::"householdRole", 'ADMIN'::"householdRole"]
            )
          )
        )
      UNION ALL
      SELECT
        g."userId",
        g."accessId",
        g.level
      FROM
        "resourceGrant" g
    ) x
    JOIN "serviceAccess" sa ON ((sa."accessId" = x."accessId"))
  )
GROUP BY
  x."userId",
  sa."accessId",
  sa.type,
  sa."householdId";
