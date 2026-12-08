-- Apply once to the new APG D1 database before enabling backend. No runtime DDL.
CREATE TABLE jobs(id TEXT PRIMARY KEY,title TEXT NOT NULL,vehicle TEXT NOT NULL,description TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('draft','published','archived')),author_id TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,published_at TEXT);
CREATE TABLE photos(id TEXT PRIMARY KEY,job_id TEXT NOT NULL REFERENCES jobs(id),object_key TEXT NOT NULL UNIQUE,content_type TEXT NOT NULL,byte_size INTEGER NOT NULL,created_at TEXT NOT NULL);
CREATE INDEX jobs_public ON jobs(status,published_at);
CREATE INDEX photos_job ON photos(job_id);
CREATE TABLE shop_status(singleton INTEGER PRIMARY KEY CHECK(singleton=1),value INTEGER NOT NULL CHECK(value BETWEEN 0 AND 6),updated_at TEXT NOT NULL,updated_by TEXT NOT NULL);
-- Customer Garage is strictly separate from the public project bulletin.
CREATE TABLE customers(id TEXT PRIMARY KEY,display_name TEXT NOT NULL,created_at TEXT NOT NULL);
CREATE TABLE customer_memberships(user_id TEXT NOT NULL,customer_id TEXT NOT NULL REFERENCES customers(id),PRIMARY KEY(user_id,customer_id));
CREATE TABLE staff_customer_access(user_id TEXT NOT NULL,customer_id TEXT NOT NULL REFERENCES customers(id),PRIMARY KEY(user_id,customer_id));
CREATE TABLE vehicles(id TEXT PRIMARY KEY,customer_id TEXT NOT NULL REFERENCES customers(id),label TEXT NOT NULL,created_at TEXT NOT NULL);
CREATE TABLE service_records(id TEXT PRIMARY KEY,vehicle_id TEXT NOT NULL REFERENCES vehicles(id),title TEXT NOT NULL,customer_summary TEXT NOT NULL,staff_notes TEXT NOT NULL DEFAULT '',status TEXT NOT NULL CHECK(status IN ('planned','in_progress','completed')),service_date TEXT NOT NULL,updated_at TEXT NOT NULL,updated_by TEXT NOT NULL);
CREATE INDEX customer_vehicles ON vehicles(customer_id);
CREATE INDEX vehicle_records ON service_records(vehicle_id,service_date);
