// Ayudas de las pruebas de Tareas: abre un canal de la demo y devuelve su token.
import { demoFetch, demoOpenAuthSession } from '@/demo';

const ORIGIN = 'https://bardo.test';

export async function openDemoChannel() {
  const callback = await demoOpenAuthSession(`${ORIGIN}/oauth/authorize?state=s1`, 'bardo://oauth/callback');
  const code = decodeURIComponent(/code=([^&]+)/.exec(callback.url)![1]);
  const token = await demoFetch(`${ORIGIN}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=authorization_code&code=${encodeURIComponent(code)}&code_verifier=v`,
  }).then(r => r.json());
  const session = await demoFetch(`${ORIGIN}/api/app/channel-session`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token.access_token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ guildId: '200', channelId: '300' }),
  }).then(r => r.json());
  return session.bardo_token as string;
}

