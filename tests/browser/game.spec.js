import {
  test,
  expect,
  startMode,
  courtReady,
  projection,
  pointer,
  dragPath,
  patches,
  color,
  distance,
} from './game-window.js';

test('lobby shows the first-visit guide and loads only the lightweight interface', async ({ gameWindow }, info) => {
  const game = await gameWindow();
  const { page } = game;
  await expect(page).toHaveTitle(/Styling网球回战/);
  await expect(page.locator('#intro')).toContainText('按住人物拖动');
  await page.screenshot({ path: info.outputPath('desktop-lobby.png'), scale: 'css' });
  await page.getByRole('button', { name: '收起新手指南' }).click();
  await page.reload();
  await expect(page.locator('#intro')).toBeHidden();
  await page.getByRole('button', { name: '新手指南', exact: true }).click();
  for (const label of ['移动', '发球', '回击', '得分']) await expect(page.locator('dialog')).toContainText(label);
  await page.getByRole('button', { name: '知道了' }).click();
  await page.waitForLoadState('networkidle');
  expect(game.requests.filter((url) => /\/models\/|\.glb\b|\/assets\/(arena|three|GLTF|DRACO)/i.test(url))).toEqual([]);
  const jsBytes = await page.evaluate(() =>
    performance
      .getEntriesByType('resource')
      .filter((e) => /\.js(?:$|\?)/.test(e.name))
      .reduce((sum, e) => sum + e.decodedBodySize, 0),
  );
  expect(jsBytes).toBeGreaterThan(0);
  expect(jsBytes).toBeLessThan(110_000);
  await startMode(game);
  expect(game.requests.some((url) => url.includes('/models/roster.json'))).toBeTruthy();
  expect(game.errors).toEqual([]);
});

for (const [device, viewport, touch] of [
  ['desktop', { width: 1100, height: 720 }, false],
  ['phone', { width: 390, height: 844 }, true],
]) {
  test(
    device + ' blank drag, player picking, immediate visual tracking, preserved offset and release',
    async ({ gameWindow }, info) => {
      const game = await gameWindow({ viewport, touch, delayDrag: true });
      const { page } = game;
      await startMode(game);
      const project = projection(viewport),
        finger = await pointer(game, touch);
      const original = game.latest().state.players[0];
      const blank = project(-2.7, 0, 4.6),
        index = game.sent.length;
      await finger.down(blank);
      await finger.move({ x: blank.x + 20, y: blank.y + 8 });
      await finger.up();
      const afterBlank = await game.state((s) => s.phase === 'ready', game.received.length);
      expect(afterBlank.state.players[0].x).toBe(original.x);
      expect(afterBlank.state.players[0].z).toBe(original.z);
      expect(game.sent.slice(index).filter((m) => m.type === 'input')).toEqual([]);
      const target = { x: -2.05, z: original.z - 0.8 };
      const path = dragPath(project, original, target);
      const torso = [project(original.x, 1.23, original.z), project(target.x, 1.23, target.z)];
      const ball = game.latest().state.ball;
      const handBall = [
        project(ball.x, ball.y, ball.z),
        project(ball.x + target.x - original.x, ball.y, ball.z + target.z - original.z),
      ];
      const before = (await patches(page, torso, 3)).map(color);
      await finger.down(path.from);
      await finger.move(path.to);
      await expect.poll(() => game.sent.some((m) => m.input?.type === 'drag')).toBe(true);
      const command = game.sent.findLast((m) => m.input?.type === 'drag').input;
      expect(command.x).toBeCloseTo(target.x, 1);
      expect(command.z).toBeCloseTo(target.z, 1);
      // The client displays the new position while the authority still sees the old one.
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      expect(game.latest().state.players[0].x).toBe(original.x);
      const during = (await patches(page, torso, 3)).map(color);
      expect(distance(before[0], during[0])).toBeGreaterThan(18);
      expect(distance(before[1], during[1])).toBeGreaterThan(18);
      const luminousPixels = (patch) =>
        patch.filter(
          (r, i) =>
            i % 4 === 0 && r > 125 && patch[i + 1] > 135 && patch[i + 2] < patch[i + 1] * 0.72 && r > patch[i + 1] * 0.6,
        ).length;
      const hand = (await patches(page, handBall, 4)).map(luminousPixels);
      expect(hand[0], 'the held ball leaves the original hand on the local preview').toBeLessThan(3);
      expect(hand[1], 'the held ball follows the serving player').toBeGreaterThan(3);
      await page.screenshot({ path: info.outputPath(device + '-drag.png'), scale: 'css' });
      game.releaseDrags();
      const reached = await game.state(
        (s) => Math.abs(s.players[0].x - target.x) < 0.08 && Math.abs(s.players[0].z - target.z) < 0.08,
      );
      await finger.up();
      await expect.poll(() => game.sent.findLast((m) => m.type === 'input')?.input.type).toBe('stop');
      const stopped = await game.state((s) => s.time >= reached.state.time + 0.24);
      expect(stopped.state.players[0].x).toBeCloseTo(target.x, 1);
      expect(stopped.state.players[0].z).toBeCloseTo(target.z, 1);
      const flickTarget = { x: 1.15, z: target.z - 0.4 },
        flick = dragPath(project, stopped.state.players[0], flickTarget);
      const flickMark = game.received.length;
      await finger.down(flick.from);
      await finger.move(flick.to);
      await finger.up();
      const flicked = await game.state(
        (s) => Math.abs(s.players[0].x - flickTarget.x) < 0.08 && Math.abs(s.players[0].z - flickTarget.z) < 0.08,
        flickMark,
      );
      const still = await game.state((s) => s.time >= flicked.state.time + 0.2);
      expect(still.state.players[0].x).toBeCloseTo(flickTarget.x, 1);
      if (touch) {
        const mark = game.received.length;
        await page.locator('[data-shot=normal]').tap();
        await game.state((s) => s.phase === 'toss' && s.ball.y >= 2.0, mark);
        await page.locator('[data-shot=power]').tap();
        await game.state((s) => s.phase === 'rally' && s.lastHit === 0 && s.event.shot === 'power', mark);
      } else {
        const x = still.state.players[0].x,
          mark = game.received.length;
        await page.keyboard.down('ArrowRight');
        await game.state((s) => s.players[0].x > x + 0.38 && s.players[0].action === 'run', mark);
        await page.keyboard.up('ArrowRight');
        await page.keyboard.press('Escape');
        await expect(page.getByRole('heading', { name: '比赛暂停' })).toBeVisible();
        await page.getByRole('button', { name: '继续比赛' }).click();
        await courtReady(page);
      }
      expect(game.errors).toEqual([]);
    },
  );
}

test('holding an avatar across a point releases the old drag and lets the next point start at its baseline', async ({ gameWindow }) => {
  const game = await gameWindow();
  await startMode(game, 'training');
  const project = projection(game.viewport);
  const mouse = await pointer(game, false);
  const frame = await game.state((s) => s.phase === 'rally');
  const target = { x: 4.3, z: 2.1 };
  const path = dragPath(project, frame.state.players[0], target);
  const mark = game.received.length;
  await mouse.down(path.from);
  await mouse.move(path.to);
  await game.state((s) => Math.abs(s.players[0].z - target.z) < 0.08, mark);
  const point = await game.state((s) => s.phase === 'point', mark);
  const reset = await game.state((s) => s.phase === 'ready' && s.time > point.state.time, mark);
  const baseline = reset.state.players[0];
  expect(baseline.z).toBeGreaterThan(9);
  const inputs = game.sent.length;
  await mouse.move({ x: path.to.x - 18, y: path.to.y + 10 });
  await mouse.up();
  await game.state((s) => s.time > reset.state.time + 0.17, mark);
  expect(game.sent.slice(inputs).filter((m) => m.input?.type === 'drag')).toEqual([]);
  const next = dragPath(project, baseline, { x: baseline.x - 1, z: baseline.z });
  await mouse.down(next.from);
  await mouse.move(next.to);
  await mouse.up();
  await game.state((s) => Math.abs(s.players[0].x - (baseline.x - 1)) < 0.10, game.received.indexOf(reset));
});

test('tablet renders all six distinct court surfaces with the chosen match settings', async ({ gameWindow }, info) => {
  const game = await gameWindow({ touch: true, viewport: { width: 820, height: 1024 } }),
    { page } = game;
  await page.locator('[data-setting=games] [data-value="6"]').tap();
  await page.locator('[data-setting=difficulty] [data-value="club"]').tap();
  await page.locator('#sound-switch').tap();
  await expect(page.locator('#sound-switch')).toHaveAttribute('aria-checked', 'false');
  const samples = [],
    project = projection(game.viewport);
  for (const [surface, label] of Object.entries({
    hard: '蓝色硬地',
    grass: '草地',
    clay: '红土',
    desert: '沙漠',
    coast: '海滨',
    moon: '月球',
  })) {
    await page.locator('#surface').selectOption(surface);
    await startMode(game, 'tour');
    const state = game.latest().state;
    expect(state.settings).toMatchObject({ surface, games: 6, difficulty: 'club', mode: 'tour' });
    await expect(page.locator('#game-venue')).toContainText(label);
    await expect(page.locator('#game-meta')).toContainText('第 1 / 5 轮');
    const [rgb] = await patches(page, [project(2.2, 0.04, 4.3)], 3);
    const sampled = color(rgb);
    for (const old of samples) expect(distance(old, sampled), label).toBeGreaterThan(8);
    samples.push(sampled);
    if (surface === 'moon') await page.screenshot({ path: info.outputPath('tablet-moon.png'), scale: 'css' });
    await page.locator('#pause').tap();
    await page.getByRole('button', { name: '返回首页' }).tap();
    await expect(page.locator('#home')).toBeVisible();
  }
  expect(game.errors).toEqual([]);
});

test('training accepts an early space press only near the incoming ball and supports ending and replaying', async ({
  gameWindow,
}, info) => {
  const game = await gameWindow(),
    { page } = game;
  await startMode(game, 'training');
  const project = projection(game.viewport),
    mouse = await pointer(game, false);
  let returned = false,
    mark = game.received.length;
  for (let tries = 0; tries < 3 && !returned; tries++) {
    const start = await game.state((s) => s.phase === 'rally' && s.lastHit === 1 && s.ball.vz > 1 && s.ball.z < -5, mark);
    const b = start.state.ball,
      z = 6.15;
    const target = { x: b.x + (b.vx * (z - b.z)) / b.vz - 0.38, z };
    const drag = dragPath(project, start.state.players[0], target);
    await mouse.down(drag.from);
    await mouse.move(drag.to);
    await game.state((s) => Math.abs(s.players[0].x - target.x) < 0.09 && Math.abs(s.players[0].z - z) < 0.09, mark);
    await mouse.up();
    // A previous input on the far side of the net must expire before the ball arrives.
    await page.keyboard.press('Space');
    const early = await game.state(
      (s) => s.phase === 'rally' && s.lastHit === 1 && s.ball.z >= z - 2.7 && s.ball.z < z - 1.75,
      mark,
    );
    expect(early.state.players[0].z - early.state.ball.z).toBeGreaterThan(1.7);
    mark = game.received.length;
    await page.keyboard.press('Space');
    const next = await game.state((s) => s.lastHit === 0 || s.phase === 'point', mark);
    if (next.state.lastHit === 0) {
      const hit = next.state.events.findLast((e) => e.type === 'hit' && e.side === 0);
      expect(hit.at - early.state.time).toBeGreaterThan(0.055);
      expect(hit.at - early.state.time).toBeLessThan(0.32);
      expect(Math.hypot(hit.x - target.x, hit.z - target.z)).toBeLessThan(1.4);
      await game.state((s) => s.training.returns >= 1, mark);
      returned = true;
    }
    mark = game.received.length;
  }
  expect(returned).toBe(true);
  await page.locator('#pause').click();
  await page.getByRole('button', { name: '结束训练' }).click();
  await expect(page.getByRole('heading', { name: '训练结束' })).toBeVisible();
  await expect(page.locator('#overlay-content')).toContainText('成功回球 1 次');
  await page.screenshot({ path: info.outputPath('training-result.png'), scale: 'css' });
  const oldCode = game.latest().room.code,
    start = game.received.length;
  await page.getByRole('button', { name: '再练一次' }).click();
  const replay = await game.waitFor((m) => m.type === 'welcome' && m.code !== oldCode, start);
  expect(replay.settings.mode).toBe('training');
  await courtReady(page);
  expect(game.latest().state.training.returns).toBe(0);
  expect(game.errors).toEqual([]);
});

for (const [art, rigName] of [
  ['bundled GLBs', 'Animated GLB'],
  ['missing GLB fallback', 'Procedural player'],
]) {
  test(
    art + ' renders facing players, animated legs and arms and a racket meeting the serve',
    async ({ gameWindow }, info) => {
      const game = await gameWindow(),
        { page } = game;
      const assets = [];
      page.on('response', (r) => {
        if (/\.glb(?:\?|$)/.test(r.url())) assets.push([new URL(r.url()).pathname, r.status()]);
      });
      if (art === 'missing GLB fallback') {
        await page.route('**/models/roster.json', (route) =>
          route.fulfill({
            json: { gojo: '/models/absent-player.glb', geto: null, itadori: null },
          }),
        );
      }
      // The standard Three.js DevTools observer exposes the rendered scene without modifying the app or rig.
      await page.evaluate(() => {
        const events = new EventTarget();
        globalThis.__THREE_DEVTOOLS__ = events;
        events.addEventListener('observe', (e) => {
          if (e.detail.isScene) globalThis.testObservedCourt = e.detail;
        });
      });
      await startMode(game);
      if (art === 'missing GLB fallback') {
        await expect.poll(() => assets).toContainEqual(['/models/absent-player.glb', 404]);
      } else {
        await expect
          .poll(() =>
            page.evaluate(() => {
              const scene = globalThis.testObservedCourt;
              const figures = ['五条悟', '夏油杰'].map((n) => scene.getObjectByName(n));
              const seated = scene.children.filter((n) => n.isInstancedMesh && n.count > 1 && n.material?.map?.isTexture);
              return (
                figures.every(
                  (n) => n.getObjectByName('Animated GLB')?.visible && !n.getObjectByName('Procedural player').visible,
                ) && seated.length > 0
              );
            }),
          )
          .toBe(true);
        expect(
          assets
            .filter(([, code]) => code === 200)
            .map(([path]) => path)
            .sort(),
        ).toEqual(['/models/geto.glb', '/models/gojo.glb', '/models/itadori.glb']);
        await page.screenshot({ path: info.outputPath('animated-glb-stadium.png'), scale: 'css' });
      }
      const facing = await page.evaluate(() => {
        const court = globalThis.testObservedCourt,
          near = court.getObjectByName('五条悟'),
          far = court.getObjectByName('夏油杰');
        return [near, far].map((p, i) => {
          const target = [far, near][i].position.clone().sub(p.position).normalize();
          return p.getWorldDirection(p.position.clone()).dot(target);
        });
      });
      expect(Math.min(...facing)).toBeGreaterThan(0.93);
      await page.keyboard.down('a');
      const joints = await page.evaluate(
        (rigName) =>
          new Promise((done) => {
            const p = globalThis.testObservedCourt.getObjectByName('五条悟'),
              rig = p.getObjectByName(rigName),
              frames = [];
            const joints = ['LeftFoot', 'RightFoot', 'RightHand'].map((n) => rig.getObjectByName(n));
            function read() {
              const relative = joints.map((n) => p.worldToLocal(n.getWorldPosition(n.position.clone())).toArray());
              frames.push({ relative, x: p.position.x });
              if (frames.length < 30) requestAnimationFrame(read);
              else done(frames);
            }
            requestAnimationFrame(read);
          }),
        rigName,
      );
      await page.keyboard.up('a');
      for (const j of [0, 1, 2]) {
        const positions = joints.map((f) => f.relative[j]);
        const extent = Math.max(...positions.flatMap((a) => positions.map((b) => distance(a, b))));
        expect(extent).toBeGreaterThan(j === 2 ? 0.045 : 0.13);
      }
      const separation = joints.map((f) => f.relative[0][2] - f.relative[1][2]);
      expect(Math.max(...separation) - Math.min(...separation)).toBeGreaterThan(0.2);
      expect(Math.abs(joints.at(-1).x - joints[0].x)).toBeGreaterThan(0.4);
      const mark = game.received.length;
      await page.keyboard.press('Space');
      await game.state((s) => s.phase === 'toss' && s.ball.y >= 2.0, mark);
      const contact = page.evaluate(
        (rigName) =>
          new Promise((done) => {
            const scene = globalThis.testObservedCourt;
            const racket = scene.getObjectByName('五条悟').getObjectByName(rigName).getObjectByName('Racket');
            const ball = scene.getObjectByName('Tennis ball'),
              distances = [];
            let frames = 0;
            function read() {
              if (document.querySelector('#phase-note').textContent.startsWith('回合')) {
                const center = racket.localToWorld(racket.position.clone().set(0, 0.59, 0));
                distances.push(center.distanceTo(ball.position));
              }
              if (++frames < 120 && distances.length < 10) requestAnimationFrame(read);
              else {
                const parents = [];
                racket.traverseAncestors((n) => parents.push(n.name));
                done({ parents, gap: Math.min(...distances) });
              }
            }
            requestAnimationFrame(read);
          }),
        rigName,
      );
      await page.keyboard.press('Space');
      await game.state((s) => s.phase === 'rally' && s.event.type === 'hit', mark);
      const { parents, gap } = await contact;
      expect(parents).toContain('RightHand');
      expect(gap).toBeLessThan(0.17);
      expect(game.errors).toEqual([]);
    },
  );
}

test('two browsers share trajectory and scoreboard, reconnect and finish a replayable three-game match', async ({
  gameWindow,
}, info) => {
  test.setTimeout(150_000);
  const a = await gameWindow(),
    b = await gameWindow({ viewport: { width: 900, height: 680 } });
  const home = await startMode(a, 'online');
  const code = await a.page.locator('.room-code').textContent();
  expect(code).toMatch(/^\d{6}$/);
  await b.page.locator('#join').click();
  await b.page.getByRole('textbox', { name: '六位房间码' }).fill(code);
  await b.page.locator('dialog').getByRole('button', { name: '加入房间' }).click();
  const guest = await b.waitFor((m) => m.type === 'welcome');
  expect(guest.side).toBe(1);
  expect(guest.code).toBe(home.code);
  await Promise.all([courtReady(a.page), courtReady(b.page)]);
  await expect(a.page.locator('.score-row').first()).toContainText('五条悟你');
  await expect(b.page.locator('.score-row').first()).toContainText('夏油杰你');
  const origin = b.latest().state.players[1],
    target = { x: origin.x + 0.85, z: origin.z };
  const drag = dragPath(projection(b.viewport, 1), origin, target),
    guestMouse = await pointer(b, false);
  await guestMouse.down(drag.from);
  await guestMouse.move(drag.to);
  await a.state((s) => Math.abs(s.players[1].x - target.x) < 0.07);
  await guestMouse.up();
  const initial = a.received.length;
  await a.page.keyboard.press('Space');
  await a.state((s) => s.phase === 'toss' && s.ball.y > 2.0, initial);
  await a.page.keyboard.press('Space');
  const flight = await a.state((s) => s.phase === 'rally' && s.ball.z < 4 && s.ball.z > 0 && s.ball.vz < 0, initial);
  const peer = await b.state((s) => s.time === flight.state.time);
  expect(peer.state.ball).toEqual(flight.state.ball);
  expect(peer.state.players).toEqual(flight.state.players);
  const point = await a.state((s) => s.score.labels[0] === '15' && s.phase === 'point', initial);
  const peerPoint = await b.state((s) => s.time === point.state.time);
  expect(peerPoint.state.score).toEqual(point.state.score);
  await expect(a.page.locator('.score-row .pts').first()).toHaveText('15');
  await expect(b.page.locator('.score-row .pts').last()).toHaveText('15');
  await a.page.screenshot({ path: info.outputPath('online-score.png'), scale: 'css' });

  const lostMark = a.received.length;
  await b.page.goto('about:blank');
  const frozen = await a.state((s, r) => r.paused && !r.waiting && !r.connected[1], lostMark);
  await expect(a.page.getByRole('heading', { name: '对手连接中断' })).toBeVisible();
  const resumeMark = b.received.length;
  await b.page.goto('/');
  const seat = await b.waitFor((m) => m.type === 'welcome', resumeMark);
  expect(seat.side).toBe(guest.side);
  expect(seat.token === guest.token).toBe(true);
  const continued = await b.state((s, r) => !r.paused, resumeMark);
  expect(continued.state.time).toBe(frozen.state.time);
  expect(continued.state.ball).toEqual(frozen.state.ball);
  expect(continued.state.score).toEqual(frozen.state.score);
  const reloadMark = b.received.length;
  await b.page.reload();
  await b.waitFor((m) => m.type === 'welcome' && m.code === code && m.side === 1, reloadMark);
  await Promise.all([courtReady(a.page), courtReady(b.page)]);

  // Play out the ordinary score on both keyboards. The guest attempts deliberately late power serves.
  let mark = a.received.length;
  for (let attempt = 0; attempt < 42; attempt++) {
    const msg = await a.state((s) => s.phase === 'ready' || s.phase === 'over', mark);
    if (msg.state.phase === 'over') break;
    const who = msg.state.server,
      actor = who === 0 ? a : b,
      from = a.received.length;
    await actor.page.keyboard.press('Space');
    if (who === 1) {
      await a.state((s) => s.phase === 'toss' && s.ball.vy < 0.5 && s.ball.y > 2.2, from);
      await actor.page.keyboard.press('ArrowRight');
    }
    await a.state((s) => s.phase === 'toss' && (who === 0 ? s.ball.y >= 1.99 : s.ball.vy < -2 && s.ball.y < 2.04), from);
    await actor.page.keyboard.press(who === 0 ? 'Space' : 'Shift+Space');
    const outcome = await a.state(
      (s) => ['point', 'over'].includes(s.phase) || (s.phase === 'ready' && s.phaseAt > msg.state.phaseAt + 0.2),
      from,
    );
    if (outcome.state.phase === 'over') break;
    mark = a.received.length;
  }
  const final = a.latest().state;
  expect(final.phase).toBe('over');
  expect(final.score.games[final.winner]).toBeGreaterThanOrEqual(3);
  await expect(a.page.getByRole('button', { name: '再来一场' })).toBeVisible();
  await expect(b.page.getByRole('button', { name: '再来一场' })).toBeVisible();
  await a.page.screenshot({ path: info.outputPath('match-result.png'), scale: 'css' });
  const restart = b.received.length;
  await b.page.getByRole('button', { name: '再来一场' }).click();
  const next = await b.state((s) => s.phase === 'ready' && s.score.games.every((x) => x === 0), restart);
  expect(next.room.code).toBe(code);
  expect(next.state.score.labels).toEqual(['0', '0']);
  await Promise.all([courtReady(a.page), courtReady(b.page)]);
  await a.page.locator('#pause').click();
  await expect(b.page.getByRole('heading', { name: '比赛暂停' })).toBeVisible();
  await a.page.getByRole('button', { name: '返回首页' }).click();
  await expect(a.page.locator('#home')).toBeVisible();
  expect([...a.errors, ...b.errors]).toEqual([]);
});
