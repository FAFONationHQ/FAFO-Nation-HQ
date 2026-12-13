ALTER TABLE public."User"
ADD COLUMN "callsignDisplay" TEXT;

ALTER TABLE public."User"
ADD CONSTRAINT "User_callsign_display_integrity"
CHECK (
  "callsignDisplay" IS NULL
  OR (
    "callsign" IS NOT NULL
    AND char_length("callsignDisplay") BETWEEN 3 AND 24
    AND "callsignDisplay" ~ '^[A-Za-z0-9]+(-[A-Za-z0-9]+)*$'
    AND lower("callsignDisplay" COLLATE "C") = "callsign"
  )
);