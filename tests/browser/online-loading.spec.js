import { courtReady, expect, startMode, test } from './game-window.js';

test('joining and reloading keep a live point frozen until both courts render, even with optional GLBs still loading', async ({ gameWindow }) => {
  const host = await gameWindow(), guest = await gameWindow();
  const room = await startMode(host, 'online');
  let engine = Promise.withResolvers();
  const models = Promise.withResolvers();
  await guest.page.route('**/assets/arena-*.js', async route => {
    await engine.promise;
    await route.continue().catch(() => {});
  });
  await guest.page.route('**/models/*.glb*', async route => {
    await models.promise;
    await route.continue().catch(() => {});
  });

  try {
    await guest.page.locator('#join').click();
    await guest.page.getByRole('textbox', { name: '六位房间码' }).fill(room.code);
    await guest.page.locator('dialog').getByRole('button', { name: '加入房间' }).click();
    const loading = await host.state((s, r) => r.connected.every(Boolean));
    expect(loading.room.paused).toBe(true);
    expect(loading.room.loading).toBe(true);
    await expect(guest.page.locator('#overlay-title')).toHaveText('正在进入球场');
    await expect(host.page.locator('#overlay-title')).toHaveText('等待球场就绪');
    await host.page.keyboard.press('Space');
    engine.resolve();
    const initial = await host.state((s, r) => !r.paused);
    expect(initial.state.time).toBe(loading.state.time);
    expect(initial.state.phase).toBe('ready');
    await Promise.all([courtReady(host.page), courtReady(guest.page)]);
    // A genuine serve is possible before any of the guest's optional character meshes finish.
    const before = host.received.length;
    await host.page.keyboard.press('Space');
    await host.state(s => s.phase === 'toss' && s.ball.y > 1.85, before);
    models.resolve();

    const reloadAt = host.received.length;
    engine = Promise.withResolvers();
    await guest.page.reload({ waitUntil: 'domcontentloaded' });
    const reconnect = await host.state((s, r) => r.connected.every(Boolean) && r.loading, reloadAt);
    expect(reconnect.state.phase).toBe('toss');
    await expect(host.page.locator('#overlay-title')).toHaveText('等待球场就绪');
    const mark = host.received.length;
    engine.resolve();
    const continued = await host.state((s, r) => !r.paused, mark);
    expect(continued.state.time).toBe(reconnect.state.time);
    expect(continued.state.ball).toEqual(reconnect.state.ball);
    expect(continued.state.score).toEqual(reconnect.state.score);
    await Promise.all([courtReady(host.page), courtReady(guest.page)]);
    expect([...host.errors, ...guest.errors]).toEqual([]);
  } finally {
    engine.resolve();
    models.resolve();
  }
});
