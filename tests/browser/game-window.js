import { expect, test as base } from '@playwright/test';
import { MathUtils, PerspectiveCamera, Vector3 } from 'three';
import { COURT } from '../../shared/court.js';

export const test = base.extend({
  gameWindow: async ({ browser, baseURL }, use) => {
    const contexts = [];
    try {
      await use(async ({ touch = false, viewport = { width: 1100, height: 720 }, delayDrag = false } = {}) => {
        const context = await browser.newContext({
          baseURL,
          viewport,
          deviceScaleFactor: 1,
          isMobile: touch,
          hasTouch: touch,
        });
        contexts.push(context);
        const page = await context.newPage();
        const received = [],
          sent = [],
          requests = [],
          errors = [],
          subscribers = new Set();
        const delays = [];
        let holding = delayDrag;
        const incoming = (raw) => {
          received.push(JSON.parse(raw));
          for (const notify of subscribers) notify();
        };
        page.on('request', (request) => requests.push(request.url()));
        page.on('pageerror', (e) => errors.push(e.message));
        if (delayDrag) {
          // Only delay genuine movement on its way to the real server. Every state frame comes from the match.
          await page.routeWebSocket('**/ws', (socket) => {
            const peer = socket.connectToServer();
            peer.onMessage((raw) => {
              incoming(raw);
              socket.send(raw);
            });
            socket.onMessage((raw) => {
              const message = JSON.parse(raw);
              sent.push(message);
              if (holding && message.input?.type === 'drag') delays.push(() => peer.send(raw));
              else peer.send(raw);
            });
          });
        } else {
          page.on('websocket', (ws) => {
            if (new URL(ws.url()).pathname !== '/ws') return;
            ws.on('framereceived', ({ payload }) => incoming(payload));
            ws.on('framesent', ({ payload }) => sent.push(JSON.parse(payload)));
          });
        }
        function waitFor(predicate, from = 0, timeout = 9000) {
          return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
              subscribers.delete(check);
              const last = received.findLast((m) => m.type === 'state');
              reject(
                new Error(
                  'Frame timeout: ' + JSON.stringify({ phase: last?.state.phase, time: last?.state.time, room: last?.room }),
                ),
              );
            }, timeout);
            function check() {
              for (; from < received.length; from++) {
                if (!predicate(received[from])) continue;
                clearTimeout(timer);
                subscribers.delete(check);
                resolve(received[from]);
                return;
              }
            }
            subscribers.add(check);
            check();
          });
        }
        await page.goto('/');
        await expect(page.locator('#health')).toHaveText('球场在线');
        return {
          page,
          context,
          received,
          sent,
          requests,
          errors,
          waitFor,
          viewport,
          state: (predicate = () => true, from, timeout) =>
            waitFor((m) => m.type === 'state' && predicate(m.state, m.room), from, timeout),
          latest: () => received.findLast((m) => m.type === 'state'),
          releaseDrags: () => {
            holding = false;
            delays.splice(0).forEach((forward) => forward());
          },
        };
      });
    } finally {
      await Promise.all(contexts.map((context) => context.close()));
    }
  },
});
export { expect };

export async function startMode(game, mode = 'quick') {
  const start = game.received.length;
  await game.page
    .locator('[data-mode="' + mode + '"]')
    .first()
    .click();
  const welcome = await game.waitFor((m) => m.type === 'welcome', start);
  await game.state((s) => s.settings.mode === mode, start);
  if (mode === 'online') await expect(game.page.locator('.room-code')).toBeVisible();
  else await courtReady(game.page);
  return welcome;
}

export async function courtReady(page) {
  await expect(page.locator('#overlay')).toBeHidden();
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

// Project known court positions into UI pointer coordinates, independently of the renderer or its picking code.
export function projection({ width, height }, side = 0) {
  const aspect = width / height,
    portrait = MathUtils.clamp((1.34 - aspect) / 0.83, 0, 1),
    sign = side ? -1 : 1;
  const camera = new PerspectiveCamera(48, aspect, 0.09, 230);
  camera.position.set(0, MathUtils.lerp(9.4, 17.5, portrait), sign * MathUtils.lerp(23.7, 23.4, portrait));
  camera.lookAt(0, 0.32, sign * MathUtils.lerp(-0.4, 3, portrait));
  camera.updateMatrixWorld(true);
  let tan = 0.337;
  for (const z of [-COURT.playerFar, COURT.playerFar])
    for (const y of [0, 2.03]) {
      const v = new Vector3(COURT.playerX + 0.63, y, z).applyMatrix4(camera.matrixWorldInverse);
      tan = Math.max(tan, Math.abs(v.x / v.z) / (aspect * 0.94), Math.abs(v.y / v.z) / 0.89);
    }
  camera.fov = MathUtils.radToDeg(2 * Math.atan(tan));
  camera.updateProjectionMatrix();
  return (x, y, z) => {
    const v = new Vector3(x, y, z).project(camera);
    return { x: ((v.x + 1) * width) / 2, y: ((1 - v.y) * height) / 2 };
  };
}

export async function pointer(game, touch) {
  const { page } = game;
  if (!touch)
    return {
      down: async (p) => {
        await page.mouse.move(p.x, p.y);
        await page.mouse.down();
      },
      move: (p) => page.mouse.move(p.x, p.y),
      up: () => page.mouse.up(),
    };
  const cdp = await game.context.newCDPSession(page);
  const dispatch = (type, p) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: p ? [{ x: p.x, y: p.y, radiusX: 3, radiusY: 3, force: 0.7, id: 1 }] : [],
    });
  return { down: (p) => dispatch('touchStart', p), move: (p) => dispatch('touchMove', p), up: () => dispatch('touchEnd') };
}

export function dragPath(project, player, target) {
  const from = project(player.x, 1.26, player.z);
  const foot = project(player.x, 0, player.z);
  const to = project(target.x, 0, target.z);
  return { from, to: { x: from.x + to.x - foot.x, y: from.y + to.y - foot.y } };
}

// Decode actual Chrome screenshots to compare regions. This works with WebGL's default non-preserved drawing buffer.
export async function patches(page, points, radius = 5) {
  const png = (await page.screenshot({ scale: 'css' })).toString('base64');
  return page.evaluate(
    async ({ png, points, radius }) => {
      const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      return points.map((p) =>
        Array.from(
          ctx.getImageData(Math.round(p.x) - radius, Math.round(p.y) - radius, 2 * radius + 1, 2 * radius + 1).data,
        ),
      );
    },
    { png, points, radius },
  );
}

export function color(patch) {
  const rgb = [0, 0, 0];
  for (let i = 0; i < patch.length; i += 4) for (let c = 0; c < 3; c++) rgb[c] += patch[i + c];
  return rgb.map((v) => v / (patch.length / 4));
}
export const distance = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
