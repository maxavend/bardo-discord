import {CHANNEL, GUILD} from './sqlite-d1.js';
import {createWebEnv} from './web-fixtures.js';

export const OWNER = 'history-owner';
export const MEMBER = 'history-member';
export const THREAD = 'history-private-thread';

// Only Discord is simulated. Both browsers complete the Worker OAuth flow
// and receive their own cookies and channel tokens against the same SQL data.
export function createChannelWorkspace() {
  const {db, env} = createWebEnv({}, {DISCORD_PERMISSION_CACHE_TTL_MS: 60_000});
  const discord = env.DISCORD_FETCH;
  const codes = new Map([['owner-code', OWNER], ['member-code', MEMBER]]);
  let revoked = false;
  env.DISCORD_FETCH = async (input, init = {}) => {
    const {pathname} = new URL(input);
    if (pathname === '/api/oauth2/token') {
      const user = codes.get(new URLSearchParams(init.body).get('code'));
      return user ? Response.json({access_token: user}) : new Response(null, {status: 400});
    }
    if (pathname === '/api/v10/users/@me') {
      const user = new Headers(init.headers).get('authorization')?.split(' ')[1];
      return [OWNER, MEMBER].includes(user) ? Response.json({id: user, username: user}) : new Response(null, {status: 401});
    }
    if (pathname === `/api/v10/guilds/${GUILD}`) return Response.json({id: GUILD, owner_id: OWNER});
    if (pathname === `/api/v10/channels/${THREAD}`) {
      return Response.json({id: THREAD, guild_id: GUILD, type: 12, parent_id: CHANNEL});
    }
    if (revoked && pathname === `/api/v10/channels/${CHANNEL}`) {
      return Response.json({id: CHANNEL, guild_id: GUILD, type: 0, permission_overwrites: [
        {type: 1, id: MEMBER, allow: '0', deny: '1024'},
      ]});
    }
    return discord(input, init);
  };
  return {db, env, setMemberRevoked: value => { revoked = value; }};
}
