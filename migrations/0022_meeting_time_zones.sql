-- Existing rows have only a wall clock. Preserve it until someone confirms
-- the zone or reschedules the meeting; today's space zone is not historical evidence.
ALTER TABLE planner_sessions ADD COLUMN time_zone TEXT;
ALTER TABLE planner_sessions ADD COLUMN scheduled_at TEXT;
