import { requireApp, unauthorized } from './app';
import { channelDocuments } from './docs';
import { channelCards } from './kanban';
import { demoSessions } from './planner';
import { fail, ok, route } from './router';
import { demoGuild } from './seed';

route('GET', '/api/app/channel-content', request => {
  if (!requireApp(request)) return unauthorized();
  const guild = demoGuild(request.query.guild_id || '');
  if (!guild) return fail(403, 'guild_forbidden', 'Este servidor no está disponible para tu cuenta.');
  return ok({
    guildId: guild.id,
    channels: (guild.channels || []).map(({ id }) => {
      const docs = channelDocuments({ guildId: guild.id, channelId: id });
      const meetings = demoSessions(guild.id, id);
      const tasks = channelCards(guild.id, id);
      const dates = [...docs, ...meetings, ...tasks].map(item => Date.parse(item.updatedAt)).filter(Number.isFinite);
      return { id, documents: docs.length, meetings: meetings.length, tasks: tasks.length,
        updatedAt: dates.length ? Math.max(...dates) : null };
    }),
  });
});
