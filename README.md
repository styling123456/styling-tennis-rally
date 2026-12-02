# Styling网球回战

Styling Game 出品的第三人称 3D 浏览器网球游戏。操控五条悟，在六种场地迎战夏油杰，或用六位房间码与好友单打。两名联网玩家都会看到自己的球员站在近端。

## 本地启动

需要 Node.js 22.12 或以上版本和 npm。日常开发使用 Vite 热更新。

```sh
npm ci
npm run dev
```

打开 [本地比赛大厅](http://localhost:3000)。手机或平板接入同一 Wi-Fi，使用电脑的局域网 IP 和端口 3000，例如 `http://192.168.1.20:3000`。服务监听 `0.0.0.0`。在同一台电脑上切换为生产模式前，先用 Ctrl+C 停止开发服务。

```sh
npm run build
npm start
```

网页、`/ws` 和 [健康检查](http://localhost:3000/healthz) 共用一个端口。希望改用其他端口时，复制 `.env.example` 为 `.env` 并修改 `PORT`。

## 玩法与操作

| 操作 | 键鼠 | 手机和平板 |
| --- | --- | --- |
| 移动 | WASD、方向键，或用鼠标左键按住自己的球员拖动 | 按住自己的球员拖动，松手停止 |
| 发球 | 空格抛球，球升起后再按空格击出 | 先点「击球」抛球，再点一次发球 |
| 普通回击 | 靠近来球时按空格 | 靠近来球时点「击球」 |
| 强力 / 切削 / 吊高球 | Shift＋空格 / Q / E | 点「强力」/「切削」/「吊高球」 |
| 暂停 / 恢复 | Esc 或右上角暂停按钮 | 右上角暂停按钮 |

拖动时保留按下位置与球员脚底的屏幕偏移。点击空白球场不会移动。回击前向左或向右移动，能把回球压向对应空档。停止横移后仍有一个短暂的瞄准窗口。可以一指拖动、另一指击球。来球将进入拍面时可提前约 0.27 秒按键；发球要等球升起。声音由 Web Audio 实时产生，首次点击后开启，可随时静音。

普通局按 0、15、30、40、平分和 AD 计分，至少领先两分才能赢局。单盘先到 3 局或 6 局且领先两局获胜。3∶3 或 6∶6 进入抢七，先到 7 分且领先两分获胜。发球进对角发球区，擦网入区重发，一发失误有二发机会。普通回合中，界内首次落地后仍可回击，第二次落地判分。

- **快速对战**可选入门、俱乐部或高手。电脑有移动速度、反应时间和落点估计误差。
- **击球训练**由远端自动送球。将球打回对面界内增加成功次数及连续记录。在暂停菜单中可结束训练并查看成绩。
- **五轮巡回赛**逐轮提升电脑难度。赢下前四轮后选择进入下一轮，第五轮获胜夺冠。
- **好友联机**由房主选定场地与赛制。在另一台设备的首页选择「加入房间」并输入六位数字码。线上局始终由同一个服务进程裁决。
- 六种场地外观为蓝色硬地、草地、红土、沙漠、海滨、月球。各场地采用相同比赛规则。

## 双窗口联机与重连测试

1. 用两个独立浏览器窗口或浏览器配置文件打开同一个服务地址。分别从首页进入，避免复制一个已经进入比赛的标签页。
2. 窗口 A 创建房间，窗口 B 输入六位房间码。A 操控五条悟，B 操控夏油杰，两个视角相对旋转 180 度。双方都能看到球场并已能操作时开赛。重连也会等待双方就绪，角色 GLB 继续在后台下载。
3. A 按两次空格完成第一发。在两边观察同一球的轨迹，放过一个界内球，让它弹跳两次，比较两边显示的局分及分数。
4. 在任一端暂停和恢复后，刷新 B 的原标签页，或临时断网再恢复。双方暂停，B 用该标签页 `sessionStorage` 中的随机令牌恢复席位，全部到齐后从原来状态继续。手动暂停会保留。断开约五分钟后释放房间。主动「返回首页」会结束该房间。

## 服务端和 Redis

`server/match.js` 在服务端推进球、碰撞、发球、AI 和各模式状态。`server/scoring.js` 处理计分。`server/rooms.js` 将每个连接绑定到自己的席位，只接受经过校验的移动、击球和比赛操作。约 30 Hz 的权威快照驱动双方渲染。浏览器插值相邻快照，并立即预览本人的拖动。

**部署只运行一个 Node.js 服务实例。** 每个房间只由创建它的进程持有。Redis 只保存与恢复房间快照，每帧球路均在进程内计算。

默认无需 Redis，单人玩法和双人联机都能运行。未配置持久化时，进程退出会清空房间。需要跨重启恢复时，在服务端环境中设置任一组：

| 方式 | 服务端变量 |
| --- | --- |
| Upstash Redis REST | `UPSTASH_REDIS_REST_URL` 和 `UPSTASH_REDIS_REST_TOKEN` |
| Redis / TLS Redis | `REDIS_URL`，以 `redis://` 或 `rediss://` 开头 |

保管密钥时仅使用 Render 环境变量或本机已忽略的 `.env`。前端无需这些变量。活动房间约每十秒保存一次，加入、断开和正常关机也会触发保存。硬终止可能回退到最近一次快照。席位以令牌摘要保存，客户端持有原令牌。快照键为 `styling-tennis:rooms:v1`，有效期 360 秒；独立部署应使用独立 Redis 数据库。健康检查的 `persistence` 可取 `memory`、`redis` 或 `upstash`。

## 角色与资源

腾讯混元 3D Studio 根据三份文字设定生成了五条悟、夏油杰和虎杖悠仁。五条悟和夏油杰分别保留 12,997 和 12,999 个三角面，观众为 3,599 个三角面。三份游戏模型共 1,420,220 字节，已使用 Meshopt 和内嵌 WebP 压缩。前排使用混元观众，远排使用低面数程序化虎杖。工程同时提供可独立运行的程序化球员。球场中的球员使用三维骨骼或关节层级，球拍挂在右手上。

首页只载入界面脚本和 WebP 美术。进场后才加载 Three.js，再读取 `public/models/roster.json`。先呈现程序化球员，待模型成功解码并验证动作后替换。对应条目为 `null`、下载失败或骨骼动作不完整时，程序化球员继续比赛。

| 角色键 | 建议资源路径 | 形态 |
| --- | --- | --- |
| `gojo` | `public/models/gojo.glb` | 五条悟，带骨骼的近端/房主球员 |
| `geto` | `public/models/geto.glb` | 夏油杰，带骨骼的远端/访客球员 |
| `itadori` | `public/models/itadori.glb` | 虎杖悠仁，前排观众的轻量模型 |

球员 GLB 应 Y 向上、正面朝 +Z、双脚在地面。提供蒙皮和 `idle`、`run`、`ready`、`serve`、`forehand`、`backhand` 六个剪辑。建议保留 `RightArm`、`RightForeArm`、`RightHand` 三个关节，在掌心挂名为 `RacketSocket.R` 的节点。节点局部 +Y 指向拍头，+Z 为拍面法线。每次替换可使用新文件名或版本查询串来更新浏览器缓存。清单示例：

```json
{
  "gojo": { "url": "/models/gojo.glb", "racketSocket": "RacketSocket.R" },
  "geto": "/models/geto.glb",
  "itadori": "/models/itadori.glb"
}
```

条目还接受 `facing`（弧度）、`scale` 和 `clips` 动作名映射，例如 `{"clips":{"run":"Jog"}}`。支持普通 GLB 与 Meshopt。使用 Draco 资源时，在清单顶层用 `dracoPath` 指定自托管解码器目录。只要保持角色动作和握拍节点约定，替换美术无需修改服务端比赛逻辑。

可在 Blender 5.3 的后台模式从三份混元源 GLB 重新裁减面数、压缩纹理和绑定动作：
```sh
blender -b --python-exit-code 1 -P tools/rig-character.py -- gojo /path/to/raw-gojo.glb public/models/gojo.glb
blender -b --python-exit-code 1 -P tools/rig-character.py -- geto /path/to/raw-geto.glb public/models/geto.glb
blender -b --python-exit-code 1 -P tools/rig-character.py -- itadori /path/to/raw-itadori.glb public/models/itadori.glb
```

## 验证

```sh
npm test
npm run build
npm run test:browser
```

macOS 有系统 Chrome 时，浏览器测试直接使用 Chrome。其他环境先运行 `npx playwright install chromium`，Linux CI 可使用 `npx playwright install --with-deps chromium`。测试另起临时端口，不占用玩家的 3000 端口。

逻辑测试覆盖距离和输入缓冲、两段发球、擦网重发、双误、出界、二跳、四种球路、平分与抢七，使用合法输入打赢入门电脑及五轮巡回赛。房间测试使用真实 WebSocket 验证双方快照、断线暂停、令牌恢复、席位过期、快照竞争和内存模式。浏览器测试覆盖桌面、触屏和双窗口。

## Render 免费部署

`render.yaml` 提供一个同源 Node Web Service。使用 Render 的 Blueprint 从本仓库创建服务，或手动配置下列参数。

| 选项 | 设置 |
| --- | --- |
| 类型 / 运行时 | Web Service / Node |
| 规格 / 实例数 | Free / 1 |
| 构建 | `npm ci --include=dev && npm run build` |
| 启动 | `npm start` |
| 健康检查 | `/healthz` |
| 端口 | 读取 Render 注入的 `PORT` |
| 可选持久化 | 在 Environment 中设置上述 Redis 变量 |

使用该服务的 HTTPS 地址进入游戏，客户端自动连接同域的 `wss://…/ws`。首次部署或免费实例空闲约 15 分钟后，访问可能要等约一分钟唤醒。休眠和重新部署均可能清空进程内房间。[Render 免费实例说明](https://render.com/docs/free) · [Render WebSocket 文档](https://render.com/docs/websocket)
