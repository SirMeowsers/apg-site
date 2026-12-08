CREATE TABLE vehicle_exteriors(
  vehicle_id TEXT PRIMARY KEY NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  paint TEXT,
  issues_json TEXT NOT NULL DEFAULT '[]',
  revision INTEGER NOT NULL DEFAULT 0
);
