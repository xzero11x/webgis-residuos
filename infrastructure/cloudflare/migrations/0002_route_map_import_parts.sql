CREATE TABLE route_map_import_part (
  version TEXT NOT NULL,
  collection TEXT NOT NULL,
  position INTEGER NOT NULL,
  part INTEGER NOT NULL,
  fragment TEXT NOT NULL,
  PRIMARY KEY (version, collection, position, part)
) STRICT, WITHOUT ROWID;
