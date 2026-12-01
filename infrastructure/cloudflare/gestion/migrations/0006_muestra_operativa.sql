CREATE TABLE muestra_predio (
  predio_id TEXT PRIMARY KEY REFERENCES predio(id),
  datos TEXT NOT NULL CHECK (json_valid(datos))
) STRICT;

CREATE TABLE muestra_revision (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  version TEXT NOT NULL
) STRICT;
