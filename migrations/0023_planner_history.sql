CREATE INDEX IF NOT EXISTS idx_planner_active_history
  ON planner_sessions(guild_id, channel_id, date DESC, created_at DESC, id DESC)
  WHERE status IS NULL OR status != 'archived';

CREATE INDEX IF NOT EXISTS idx_planner_archived_history
  ON planner_sessions(guild_id, channel_id, updated_at DESC, date DESC, id DESC)
  WHERE status = 'archived';
