// One process owns the matches. Redis stores an expiring checkpoint between process lifetimes.
const KEY = 'styling-tennis:rooms:v1';
const TTL_SECONDS = 360;

export async function openStore(env = process.env) {
  const url = env.UPSTASH_REDIS_REST_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN;
  if (url || token) {
    if (!url || !token) throw new Error('Incomplete Upstash settings');
    async function command(args) {
      const response = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(args),
        signal: AbortSignal.timeout(3500),
      });
      if (!response.ok) throw new Error('Redis REST request failed');
      const data = await response.json();
      if (data.error) throw new Error('Redis REST command failed');
      return data.result;
    }
    return {
      kind: 'upstash',
      async read() { return JSON.parse(await command(['GET', KEY])); },
      async write(snapshot) {
        if (snapshot.rooms.length) await command(['SET', KEY, JSON.stringify(snapshot), 'EX', TTL_SECONDS]);
        else await command(['DEL', KEY]);
      },
    };
  }
  if (!env.REDIS_URL) return null;
  const { createClient } = await import('redis');
  const client = createClient({
    url: env.REDIS_URL,
    disableOfflineQueue: true,
    commandOptions: { timeout: 3500 },
    socket: { connectTimeout: 3000, reconnectStrategy: false },
  });
  // The operation promise reports connection failures without logging connection URLs.
  client.on('error', () => {});
  async function connect() {
    if (!client.isOpen) await client.connect();
  }
  return {
    kind: 'redis',
    async read() {
      await connect();
      return JSON.parse(await client.get(KEY));
    },
    async write(snapshot) {
      await connect();
      if (snapshot.rooms.length) await client.set(KEY, JSON.stringify(snapshot), { EX: TTL_SECONDS });
      else await client.del(KEY);
    },
    async close() {
      if (client.isOpen) client.destroy();
    },
  };
}
