CREATE TABLE route_map_feature (
  version TEXT NOT NULL,
  collection TEXT NOT NULL CHECK (collection IN ('trazos', 'flechas', 'marcadores')),
  position INTEGER NOT NULL CHECK (position >= 0),
  feature TEXT NOT NULL CHECK (json_valid(feature)),
  PRIMARY KEY (version, collection, position)
) STRICT, WITHOUT ROWID;

CREATE TABLE route_map_release (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  version TEXT NOT NULL
) STRICT;
