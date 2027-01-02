-- The old per-semester course tables. The site reads built data files now, so
-- nothing reads or writes these. Dropped in foreign-key-safe order.
DROP TABLE IF EXISTS class_slots;
DROP TABLE IF EXISTS class_indexes;
DROP TABLE IF EXISTS offering_programmes;
DROP TABLE IF EXISTS prerequisites;
DROP TABLE IF EXISTS exams;
DROP TABLE IF EXISTS offerings;
DROP TABLE IF EXISTS programmes;
DROP TABLE IF EXISTS semesters;
DROP TABLE IF EXISTS loads;
