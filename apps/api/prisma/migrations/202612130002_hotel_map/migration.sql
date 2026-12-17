-- Use PostgreSQL's native point-in-box index for viewport reads, with no
-- PostGIS dependency or table rewrite. Keep this migration a single statement
-- so production catalogue imports can continue during the index build.
CREATE INDEX CONCURRENTLY "TboHotel_map_point_idx"
  ON "TboHotel" USING gist (
    point((content->>'longitude')::double precision, (content->>'latitude')::double precision)
  )
  WHERE active;
