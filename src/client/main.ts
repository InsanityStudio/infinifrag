// Main client entry point: 4-Server Auto-Host/Join Lobby + 1:1 Game Loop
import styleCss from './style.css?inline';

const styleEl = document.createElement('style');
styleEl.textContent = styleCss;
document.head.appendChild(styleEl);
import { IFPlayer, IFWorldData } from '../shared/datatypes.ts';
import { getProjectileExplodeFromDesc } from '../shared/projCalc.ts';
import {
  DEFAULT_SPRITE,
  GameMode,
  IFBuffer,
  MAX_EP,
  MODE_BUILDANYWHERE,
  MODE_CAPTURETHEFLAG,
  MODE_DEATHMATCH,
  MODE_TEAMDEATHMATCH,
  MSG_ADDBLOCK,
  MSG_ADDBULLET,
  MSG_ADDPLAYER,
  MSG_ADDPOINT,
  MSG_ADDVALID,
  MSG_BUILD_ANYWHERE,
  MSG_CHAT,
  MSG_DELBLOCK,
  MSG_DELPLAYER,
  MSG_DELPOINT,
  MSG_FLAGINFO,
  MSG_GAMEINFO_BASIC,
  MSG_GAMEINFO_CTF,
  MSG_KILLCLIENT,
  MSG_LOGIN,
  MSG_PINGPONG,
  MSG_PLAYERINFO,
  MSG_QUIT,
  MSG_SCORE,
  MSG_SETID,
  MSG_SETPLAYERDESC,
  MSG_SOUND,
  MSG_WARPEACE,
  PacketStream,
  SOUND_BOMB,
  STARTING_EP,
  WDESC_LENGTH,
  decodeAscii,
  fixFloat,
  safeByteConv,
} from '../shared/protocol.ts';
import { IFEngine } from './engine.ts';
import { IFHud } from './hud.ts';
import { IFRenderer } from './renderer.ts';
import { IFSound } from './sound.ts';
import { SpriteEditorWidget } from './spriteEditor.ts';
import {
  IFTransport,
  LocalTransport,
  P2PModeTransport,
  WebSocketTransport,
} from './transport.ts';

const app = document.getElementById('app')!;

interface LaunchConfig {
  name: string;
  sprite: string;
  connectionType: 'p2p' | 'local' | 'ws';
  mode: GameMode;
  wsUrl: string;
}

let savedName = localStorage.getItem('if_name') || 'krispykrem';
let savedSprite = localStorage.getItem('if_sprite') || DEFAULT_SPRITE;
let savedWsUrl = localStorage.getItem('if_wsurl') || 'ws://localhost:8080';

function showLobby(statusMsg = ''): void {
  app.innerHTML = `
    <div class="lobby-shell">
      <div class="lobby-card">
        <h1>Welcome to Infinifrag!</h1>
        ${statusMsg ? `<div class="lobby-status">${statusMsg}</div>` : ''}
        <div class="lobby-grid">
          <div class="lobby-col">
            <label class="field-label">Username</label>
            <input id="inp-name" class="field-input" type="text" maxlength="32" value="${savedName}" />

            <div class="section-box">
              <h2>Choose a Server (Auto-Host / Auto-Join)</h2>
              <p class="hint">
                If nobody is in a mode, your browser hosts it for others to join.
                If a server is active, you join it automatically.
              </p>
              <div class="mode-grid">
                <button class="btn-primary mode-btn" data-mode="${MODE_DEATHMATCH}">Deathmatch</button>
                <button class="btn-primary mode-btn" data-mode="${MODE_TEAMDEATHMATCH}">Team Deathmatch</button>
                <button class="btn-primary mode-btn" data-mode="${MODE_CAPTURETHEFLAG}">Capture the Flag</button>
                <button class="btn-primary mode-btn" data-mode="${MODE_BUILDANYWHERE}">Build Anywhere</button>
              </div>
            </div>

            <details class="advanced-box">
              <summary>Advanced: Custom WebSocket / Offline Solo</summary>
              <div style="margin-top:8px">
                <label class="field-label">WebSocket Server URL</label>
                <input id="inp-ws" class="field-input" type="text" value="${savedWsUrl}" />
                <div class="adv-row">
                  <button id="btn-ws" class="btn-secondary">Join Custom WS</button>
                  <button id="btn-local" class="btn-secondary">Offline Sandbox</button>
                </div>
              </div>
            </details>

            <div class="controls-legend">
              WASD Move · Space Jump · 1 Blocks · 2 Weapon · 3 Satchel · E Weapon/Block Menu · Tab Console/Scores
            </div>
          </div>

          <div class="lobby-col">
            <label class="field-label">Sprite Editor (8×8)</label>
            <div id="sprite-editor-mount"></div>
          </div>
        </div>
      </div>
    </div>
  `;

  const nameInput = document.getElementById('inp-name') as HTMLInputElement;
  const wsInput = document.getElementById('inp-ws') as HTMLInputElement;
  const seMount = document.getElementById('sprite-editor-mount')!;

  const se = new SpriteEditorWidget(seMount, savedSprite, (val) => {
    savedSprite = val;
    localStorage.setItem('if_sprite', val);
  });

  const launch = (connectionType: 'p2p' | 'local' | 'ws', mode: GameMode) => {
    const name = (nameInput.value.trim() || 'krispykrem').slice(0, 32);
    const sprite = se.getValue();
    const wsUrl = wsInput.value.trim() || 'ws://localhost:8080';
    savedName = name;
    savedSprite = sprite;
    savedWsUrl = wsUrl;
    localStorage.setItem('if_name', name);
    localStorage.setItem('if_sprite', sprite);
    localStorage.setItem('if_wsurl', wsUrl);
    startGame({ name, sprite, connectionType, mode, wsUrl });
  };

  document.querySelectorAll<HTMLButtonElement>('.mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = Number(btn.dataset.mode) as GameMode;
      launch('p2p', mode);
    });
  });

  document.getElementById('btn-ws')!.addEventListener('click', () => launch('ws', MODE_DEATHMATCH));
  document.getElementById('btn-local')!.addEventListener('click', () => launch('local', MODE_BUILDANYWHERE));
}

function startGame(cfg: LaunchConfig): void {
  app.innerHTML = `
    <div class="game-shell">
      <canvas id="game-canvas"></canvas>
    </div>
  `;

  const shell = app.querySelector('.game-shell') as HTMLDivElement;
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;

  const sound = new IFSound();
  sound.unlock();

  const worldData = new IFWorldData();
  const renderer = new IFRenderer(canvas);
  const hud = new IFHud(shell, worldData);
  const packetStream = new PacketStream();

  let running = true;
  let rafId = 0;
  let quittingConfirm = false;

  const transport: IFTransport =
    cfg.connectionType === 'p2p'
      ? new P2PModeTransport(cfg.mode)
      : cfg.connectionType === 'local'
      ? new LocalTransport(cfg.mode)
      : new WebSocketTransport(cfg.wsUrl);

  transport.onStatus = (msg) => {
    hud.writeChat(msg);
  };

  const sendBytes = (bytes: Uint8Array) => {
    if (running) transport.send(bytes);
  };

  const engine = new IFEngine(worldData, sound, {
    send: sendBytes,
    writeChat: (msg) => hud.writeChat(msg),
  });

  const handleConsoleCommand = (text: string) => {
    if (text === 'quit') {
      if (!quittingConfirm) {
        quittingConfirm = true;
        hud.writeChat("SType 'quit' in the console again to leave the game...");
      } else {
        cleanup('Returned to launcher.');
      }
      return;
    }
    quittingConfirm = false;

    if (text === 'kill') {
      const buf = new IFBuffer();
      buf.addByte(MSG_DELPOINT);
      buf.addByte(worldData.id);
      sendBytes(buf.toUint8Array());
      engine.respawn();
      return;
    }
    if (text === 'help') {
      hud.writeChat('SValid commands: help, kill, quit, weapon1, weapon2');
      return;
    }
    if (text.startsWith('weapon1') && text.length === WDESC_LENGTH + 8) {
      worldData.weapon1 = text.slice(8);
      return;
    }
    if (text.startsWith('weapon2') && text.length === WDESC_LENGTH + 8) {
      worldData.weapon2 = text.slice(8);
      return;
    }

    const buf = new IFBuffer();
    buf.addByte(MSG_CHAT);
    buf.addByte(Math.min(255, text.length));
    buf.addString(text.slice(0, 255));
    sendBytes(buf.toUint8Array());
  };

  // Incoming packet handler (1:1 port of main.pyc)
  const handlePacket = (pkt: Uint8Array) => {
    const op = pkt[0];

    if (op === MSG_SETID) {
      worldData.id = pkt[1];
      engine.respawn(true);
      const buf = new IFBuffer();
      buf.addByte(MSG_SETPLAYERDESC);
      buf.addByte(worldData.id);
      buf.addByte(cfg.sprite.length);
      buf.addString(cfg.sprite);
      sendBytes(buf.toUint8Array());
      return;
    }

    if (op === MSG_ADDPLAYER) {
      const pid = pkt[1];
      const len = pkt[2];
      const name = decodeAscii(pkt, 3, 3 + len);
      worldData.players.set(pid, new IFPlayer(pid, name));
      return;
    }

    if (op === MSG_DELPLAYER) {
      worldData.players.delete(pkt[1]);
      return;
    }

    if (op === MSG_PINGPONG) {
      const buf = new IFBuffer();
      buf.addByte(MSG_PINGPONG);
      sendBytes(buf.toUint8Array());
      return;
    }

    if (op === MSG_BUILD_ANYWHERE) {
      worldData.build_anywhere = true;
      return;
    }

    if (op === MSG_KILLCLIENT) {
      cleanup('Disconnected by server.');
      return;
    }

    if (op === MSG_CHAT) {
      const len = pkt[1];
      const text = decodeAscii(pkt, 2, 2 + len);
      hud.writeChat(text);
      return;
    }

    if (op === MSG_SETPLAYERDESC) {
      const pid = pkt[1];
      const len = pkt[2];
      const desc = decodeAscii(pkt, 3, 3 + len);
      const p = worldData.players.get(pid);
      if (p) p.desc = desc;
      return;
    }

    if (op === MSG_ADDBLOCK) {
      const x = pkt[1];
      const y = pkt[2];
      const z = pkt[3];
      const len = pkt[4];
      const desc = decodeAscii(pkt, 5, 5 + len);
      worldData.map.setBlock(x, y, z, desc);
      return;
    }

    if (op === MSG_DELBLOCK) {
      worldData.map.delBlock(pkt[1], pkt[2], pkt[3]);
      return;
    }

    if (op === MSG_PLAYERINFO) {
      const pid = pkt[1];
      if (pid !== worldData.id) {
        const p = worldData.players.get(pid);
        if (p) {
          p.x = fixFloat(pkt[2], pkt[3]);
          p.y = fixFloat(pkt[4], pkt[5]);
          p.z = fixFloat(pkt[6], pkt[7]);
        }
      }
      return;
    }

    if (op === MSG_ADDBULLET) {
      const x = fixFloat(pkt[1], pkt[2]);
      const y = fixFloat(pkt[3], pkt[4]);
      const z = fixFloat(pkt[5], pkt[6]);
      const vx = pkt[7] - 128 + pkt[8] / 256;
      const vy = pkt[9] - 128 + pkt[10] / 256;
      const vz = pkt[11] - 128 + pkt[12] / 256;
      const ownerId = pkt[13];
      const len = pkt[14];
      const desc = decodeAscii(pkt, 15, 15 + len);
      worldData.projectiles.push({
        x,
        y,
        z,
        vx,
        vy,
        vz,
        desc,
        ownerId,
        explodeTimer: getProjectileExplodeFromDesc(desc),
      });
      return;
    }

    if (op === MSG_SCORE) {
      const n = pkt[1];
      for (let i = 0; i < n; i++) {
        const pid = pkt[2 + 2 * i];
        const score = pkt[3 + 2 * i];
        const p = worldData.players.get(pid);
        if (p) p.score = score;
      }
      return;
    }

    if (op === MSG_GAMEINFO_BASIC) {
      worldData.projectileID = pkt[1];
      worldData.spawn = [pkt[2] + 0.5, pkt[3] + 0.5, pkt[4]];
      worldData.map.xlen = pkt[5];
      worldData.map.ylen = pkt[6];
      engine.respawn(true);
      return;
    }

    if (op === MSG_ADDVALID) {
      worldData.map.addValid(pkt[1], pkt[2]);
      return;
    }

    if (op === MSG_WARPEACE) {
      worldData.warPeace = pkt[1];
      sound.playWarPeaceSound(pkt[1]);
      return;
    }

    if (op === MSG_GAMEINFO_CTF) {
      worldData.flagLocations = [
        [pkt[1], pkt[2]],
        [pkt[3], pkt[4]],
      ];
      worldData.playingCTF = true;
      return;
    }

    if (op === MSG_SOUND) {
      if (pkt[1] === SOUND_BOMB) {
        sound.play('bomb', 0.7);
      }
      return;
    }

    if (op === MSG_FLAGINFO) {
      const pid = pkt[1];
      const flag = pkt[2];
      const p = worldData.players.get(pid);
      if (p) p.flag = flag;
      if (pid === worldData.id) {
        if (flag === 0) sound.play('hardclick', 0.6);
        else sound.play('flag', 0.7);
      }
    }
  };

  transport.onData = (chunk) => {
    const packets = packetStream.push(chunk);
    for (const pkt of packets) {
      handlePacket(pkt);
    }
  };

  transport.onClose = (reason) => {
    if (running) {
      cleanup(reason || 'Disconnected from server.');
    }
  };

  // Send MSG_LOGIN
  const loginBuf = new IFBuffer();
  loginBuf.addByte(MSG_LOGIN);
  loginBuf.addByte(cfg.name.length);
  loginBuf.addString(cfg.name);
  sendBytes(loginBuf.toUint8Array());

  const onMouseMove = (e: MouseEvent) => {
    if (document.pointerLockElement !== canvas) return;
    if (hud.drawMenu) {
      hud.moveVirtualMouse(e.movementX, e.movementY);
    } else if (!hud.typing) {
      engine.onMouseMove(e.movementX, e.movementY);
    }
  };

  const onMouseDown = (e: MouseEvent) => {
    sound.unlock();
    if (document.pointerLockElement !== canvas) {
      Promise.resolve(canvas.requestPointerLock?.()).catch(() => {});
      return;
    }
    if (hud.drawMenu) {
      if (e.button === 0) {
        sound.play('softclick', 0.5);
        hud.click(hud.vmouse[0], hud.vmouse[1]);
      }
      return;
    }
    if (!hud.typing) {
      engine.onMouseDown(e.button);
    }
  };

  const onContextMenu = (e: MouseEvent) => e.preventDefault();

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      sound.play('softclick', 0.5);
      hud.typing = !hud.typing;
      if (!hud.typing) hud.typestr = '';
      engine.keys.w = engine.keys.a = engine.keys.s = engine.keys.d = false;
      return;
    }

    if (hud.typing) {
      e.preventDefault();
      if (e.key === 'Enter') {
        sound.play('softclick', 0.5);
        const cmd = hud.typestr;
        hud.typestr = '';
        hud.typing = false;
        if (cmd.length > 0) handleConsoleCommand(cmd);
      } else if (e.key === 'Backspace') {
        hud.typestr = hud.typestr.slice(0, -1);
      } else if (e.key === 'Escape') {
        hud.typestr = '';
        hud.typing = false;
      } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
        hud.typestr += e.key;
      }
      return;
    }

    if (e.key === 'e' || e.key === 'E') {
      e.preventDefault();
      hud.drawMenu = !hud.drawMenu;
      hud.vmouse = [Math.floor(window.innerWidth / 2), Math.floor(window.innerHeight / 2)];
      engine.keys.w = engine.keys.a = engine.keys.s = engine.keys.d = false;
      return;
    }

    if (hud.drawMenu) return;

    if (e.key === '1') {
      sound.play('softclick', 0.5);
      worldData.weapon = 1;
    } else if (e.key === '2') {
      sound.play('softclick', 0.5);
      worldData.weapon = 2;
    } else if (e.key === '3') {
      sound.play('softclick', 0.5);
      worldData.weapon = 3;
    } else if (e.code === 'KeyW') {
      engine.keys.w = true;
    } else if (e.code === 'KeyS') {
      engine.keys.s = true;
    } else if (e.code === 'KeyA') {
      engine.keys.a = true;
    } else if (e.code === 'KeyD') {
      engine.keys.d = true;
    } else if (e.code === 'Space') {
      e.preventDefault();
      engine.jump();
    }
  };

  const onKeyUp = (e: KeyboardEvent) => {
    if (e.code === 'KeyW') engine.keys.w = false;
    else if (e.code === 'KeyS') engine.keys.s = false;
    else if (e.code === 'KeyA') engine.keys.a = false;
    else if (e.code === 'KeyD') engine.keys.d = false;
  };

  const onResize = () => {
    renderer.resize(window.innerWidth, window.innerHeight);
    hud.resize(window.innerWidth, window.innerHeight);
  };

  window.addEventListener('mousemove', onMouseMove);
  shell.addEventListener('mousedown', onMouseDown);
  shell.addEventListener('contextmenu', onContextMenu);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('resize', onResize);

  onResize();
  Promise.resolve(canvas.requestPointerLock?.()).catch(() => {});

  function cleanup(message: string): void {
    if (!running) return;
    running = false;
    cancelAnimationFrame(rafId);
    if (document.pointerLockElement) document.exitPointerLock();

    const qbuf = new IFBuffer();
    qbuf.addByte(MSG_QUIT);
    try {
      transport.send(qbuf.toUint8Array());
    } catch {
      // ignore
    }
    transport.close();

    window.removeEventListener('mousemove', onMouseMove);
    shell.removeEventListener('mousedown', onMouseDown);
    shell.removeEventListener('contextmenu', onContextMenu);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('resize', onResize);
    hud.destroy();

    showLobby(message);
  }

  let lastTime = performance.now();
  let lastSentPos: [number, number, number] = [-1, -1, -1];

  const frame = (now: number) => {
    if (!running) return;
    rafId = requestAnimationFrame(frame);

    const elapsed = Math.max(1, now - lastTime);
    lastTime = now;

    worldData.max_ep = Math.min(MAX_EP, worldData.max_ep + 0.015 * (elapsed / 22.2));
    const me = worldData.players.get(worldData.id);
    if (me) {
      me.ep = Math.min(worldData.max_ep, me.ep + elapsed * 0.007);
    }

    engine.physics(elapsed);
    renderer.render(worldData, engine.camera);
    hud.fps = 1000 / elapsed;
    hud.draw();

    // Death check (main.pyc lines 421-439)
    if (me && me.hp <= 0) {
      me.hp = 100;
      worldData.max_ep = STARTING_EP;
      me.ep = worldData.max_ep;
      worldData.have_bomb = true;

      if (!worldData.playingCTF) {
        const buf = new IFBuffer();
        buf.addByte(MSG_ADDPOINT);
        buf.addByte(worldData.lastHit >= 0 ? worldData.lastHit : worldData.id);
        sendBytes(buf.toUint8Array());
      } else {
        const buf = new IFBuffer();
        buf.addByte(MSG_FLAGINFO);
        buf.addByte(worldData.id);
        buf.addByte(0);
        sendBytes(buf.toUint8Array());
      }
      engine.respawn();
    }

    // CTF Flag pickup & capture (main.pyc lines 442-472)
    if (worldData.playingCTF && me && worldData.dead_count === 0) {
      const [px, py, pz] = engine.getPos();
      const teamIdx = worldData.projectileID === 0 ? 0 : 1;
      if (me.flag === 0) {
        const opp = worldData.flagLocations[1 - teamIdx];
        if (
          px > opp[0] &&
          px < opp[0] + 1 &&
          py > opp[1] &&
          py < opp[1] + 1 &&
          pz < engine.camera.HEIGHT * 2
        ) {
          const buf = new IFBuffer();
          buf.addByte(MSG_FLAGINFO);
          buf.addByte(worldData.id);
          buf.addByte(2 - teamIdx);
          sendBytes(buf.toUint8Array());
        }
      } else {
        const own = worldData.flagLocations[teamIdx];
        if (
          px > own[0] &&
          px < own[0] + 1 &&
          py > own[1] &&
          py < own[1] + 1 &&
          pz < engine.camera.HEIGHT * 2
        ) {
          sound.play('flag', 0.7);
          const fbuf = new IFBuffer();
          fbuf.addByte(MSG_FLAGINFO);
          fbuf.addByte(worldData.id);
          fbuf.addByte(0);
          sendBytes(fbuf.toUint8Array());

          const pbuf = new IFBuffer();
          pbuf.addByte(MSG_ADDPOINT);
          pbuf.addByte(teamIdx);
          sendBytes(pbuf.toUint8Array());
          me.flag = 0;
        }
      }
    }

    // Broadcast position when moved
    const newPos = engine.getPos();
    if (
      worldData.id !== -1 &&
      (Math.abs(newPos[0] - lastSentPos[0]) > 0.005 ||
        Math.abs(newPos[1] - lastSentPos[1]) > 0.005 ||
        Math.abs(newPos[2] - lastSentPos[2]) > 0.005)
    ) {
      lastSentPos = newPos;
      const buf = new IFBuffer();
      buf.addByte(MSG_PLAYERINFO);
      buf.addByte(worldData.id);
      buf.addFloat(safeByteConv(newPos[0]));
      buf.addFloat(safeByteConv(newPos[1]));
      buf.addFloat(safeByteConv(newPos[2]));
      sendBytes(buf.toUint8Array());
    }
  };

  rafId = requestAnimationFrame(frame);
}

showLobby();
