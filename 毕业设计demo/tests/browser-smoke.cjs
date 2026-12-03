const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const project = path.resolve(__dirname, '..');
const build = path.resolve(process.argv.slice(2).find(argument => argument !== '--full') || path.join(project, 'build', 'web-mobile'));
const full = process.argv.includes('--full');
const edge = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const W = 720, H = 1080;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.wasm': 'application/wasm' };
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function until(read, label, timeout = 15000) {
    const end = Date.now() + timeout;
    do {
        const value = await read();
        if (value) return value;
        await delay(65);
    } while (Date.now() < end);
    throw new Error('超时等待 ' + label);
}

function devtools(address, errors) {
    const socket = new WebSocket(address);
    const pending = new Map();
    let id = 0;
    socket.addEventListener('message', ({ data }) => {
        const message = JSON.parse(data);
        if (message.method === 'Runtime.exceptionThrown') {
            const detail = message.params.exceptionDetails;
            errors.push(detail.exception?.description ?? detail.text);
        }
        if (!pending.has(message.id)) return;
        const { resolve, reject } = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) reject(new Error(message.error.message));
        else resolve(message.result);
    });
    const opened = new Promise((resolve, reject) => {
        socket.addEventListener('open', resolve, { once: true });
        socket.addEventListener('error', reject, { once: true });
    });
    const call = async (method, params = {}) => {
        await opened;
        return new Promise((resolve, reject) => {
            const current = ++id;
            pending.set(current, { resolve, reject });
            socket.send(JSON.stringify({ id: current, method, params }));
        });
    };
    return { call, close: () => socket.close() };
}

async function main() {
    assert.ok(fs.existsSync(path.join(build, 'index.html')), '请先构建 Cocos Web Mobile');
    fs.mkdirSync(path.join(project, 'temp'), { recursive: true });
    let campaign;
    if (full) {
        execFileSync(process.execPath, [path.join(__dirname, 'core.test.cjs'), '--record'], { stdio: 'inherit' });
        campaign = JSON.parse(fs.readFileSync(path.join(project, 'temp', 'browser-replay-1001.json'), 'utf8'));
    }
    const profile = fs.mkdtempSync(path.join(project, 'temp', 'edge-smoke-'));
    const server = http.createServer((req, res) => {
        const url = new URL(req.url, 'http://localhost');
        const relative = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
        const file = path.resolve(build, '.' + relative);
        if (!file.startsWith(build + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
            res.writeHead(404).end();
            return;
        }
        res.setHeader('Content-Type', MIME[path.extname(file)] || 'application/octet-stream');
        fs.createReadStream(file).pipe(res);
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const browser = spawn(edge, ['--headless=new', '--no-first-run', '--hide-scrollbars', '--enable-unsafe-swiftshader',
        '--disable-background-networking', '--disable-extensions', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'],
    { windowsHide: true, stdio: 'ignore' });
    let browserError;
    browser.on('error', error => { browserError = error; });
    let cdp;
    const errors = [];
    try {
        const port = await until(() => {
            if (browserError) throw browserError;
            const file = path.join(profile, 'DevToolsActivePort');
            return fs.existsSync(file) && Number(fs.readFileSync(file, 'utf8').split('\n')[0]);
        }, 'Edge 调试端口');
        const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
        const tab = tabs.find(item => item.type === 'page');
        cdp = devtools(tab.webSocketDebuggerUrl, errors);
        const { call } = cdp;
        await call('Runtime.enable');
        await call('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
        const base = `http://127.0.0.1:${server.address().port}`;
        const state = async () => {
            const response = await call('Runtime.evaluate', { expression: 'window.__starTrail?.state()', returnByValue: true });
            return response.result.value;
        };
        async function waitState(predicate, text) {
            let last;
            try {
                return await until(async () => {
                    if (errors.length) throw new Error(errors.join('\n'));
                    last = await state();
                    return last && !last.busy && predicate(last) && last;
                }, text);
            } catch (error) {
                if (last) console.error({ screen: last.screen, modal: last.modal, busy: last.busy,
                    phase: last.match?.phase, steps: last.match?.steps, score: last.match?.score });
                throw error;
            }
        }
        const coord = (x, y) => ({ x: W / 2 + x, y: H / 2 - y });
        async function click(x, y) {
            const position = coord(x, y);
            await call('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...position });
            await call('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...position });
        }
        async function touch(from, to = null) {
            await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...coord(...from), id: 1 }] });
            if (to) await call('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...coord(...to), id: 1 }] });
            await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        }
        const cell = i => [(i % 8) * 76 - 266, 251 - Math.floor(i / 8) * 76];
        async function screenshot(name) {
            const image = await call('Page.captureScreenshot', { format: 'png' });
            fs.writeFileSync(path.join(project, 'temp', name), Buffer.from(image.data, 'base64'));
        }
        async function checkIceDisplay(match) {
            const { result, exceptionDetails } = await call('Runtime.evaluate', {
                expression: `System.import('cc').then(({ director, Label, Sprite }) => {
                    const ui = director.getScene().getChildByPath('Canvas/Interface');
                    const play = ui.getChildByPath('Pages/Play');
                    const palette = ui.getChildByName('SpriteLibrary');
                    const ice = palette.getChildByName('ice').getComponent(Sprite).spriteFrame;
                    const deep = palette.getChildByName('ice-deep').getComponent(Sprite).spriteFrame;
                    const cells = play.getChildByPath('Board/Cells');
                    return {
                        cells: Array.from({ length: 64 }, (_, i) => {
                            const cell = cells.getChildByName('Cell' + i);
                            const frame = cell.getComponent(Sprite).spriteFrame;
                            return [cell.getChildByName('IceCount').getComponent(Label).string, frame === deep ? 2 : frame === ice ? 1 : 0];
                        }),
                        hud: play.getChildByPath('GoalStrip/Goals').getComponent(Label).string,
                    };
                })`,
                awaitPromise: true,
                returnByValue: true,
            });
            assert.ok(!exceptionDetails, exceptionDetails?.exception?.description ?? exceptionDetails?.text);
            assert.deepEqual(result.value.cells, match.ice.map(layers => [layers ? String(layers) : '', layers]));
            const goal = match.goals.find(item => item.name === '清冰');
            if (goal) assert.ok(result.value.hud.includes(`清冰 ${goal.value} / ${goal.need}`));
            else assert.ok(!result.value.hud.includes('清冰'));
        }
        const go = seed => call('Page.navigate', { url: base + '/?seed=' + seed + '&qa=1' });
        await go(1001);
        await waitState(s => s.screen === 'menu', '主菜单');
        await screenshot('smoke-menu.png');
        await click(0, -104);
        await waitState(s => s.screen === 'levels', '选关');
        await click(166, 232);
        await waitState(s => s.index === 1, '显示锁住的第 2 关');
        await click(0, -435);
        await waitState(s => s.screen === 'levels', '锁定关不进入');
        await click(-166, 232);
        await waitState(s => s.index === 0, '选择第 1 关');
        await click(0, -435);
        await waitState(s => s.screen === 'play', '第 1 关');
        await screenshot('smoke-board.png');
        await click(...cell(38));
        await click(...cell(39));
        await click(264, 482);
        await waitState(s => s.match.score === 910 && s.match.steps === 19 && s.modal === '暂停', '鼠标交换完成后暂停');
        await click(...cell(38));
        await click(...cell(46));
        assert.equal((await state()).match.score, 910);
        await click(-173, -91);
        await waitState(s => !s.modal, '继续');
        for (const [a, b, score] of [[38, 46, 1450], [13, 21, 1910], [29, 37, 2190], [21, 29, 3420]]) {
            await click(...cell(a)); await click(...cell(b));
            await waitState(s => s.match.score === score, 'L1 ' + score);
        }
        await waitState(s => s.modal === '目标达成', '目标达成弹窗');
        await click(130, -91);
        await waitState(s => s.match.phase === 'chasing', '继续冲星');
        for (const [a, b, score] of [[2, 3, 3600], [17, 18, 3880], [18, 26, 4420]]) {
            await click(...cell(a)); await click(...cell(b));
            await waitState(s => s.match.score === score, 'L1 ' + score);
        }
        const win = await waitState(s => s.screen === 'result', '结算界面');
        assert.equal(win.profile.experience, 193);
        assert.equal(win.profile.progress[1].best, 3);
        await screenshot('smoke-result.png');

        await click(0, -347);
        await waitState(s => s.screen === 'play' && s.index === 1, '下一关');
        for (const [a, b, score] of [[48, 49, 942], [40, 41, 1229], [48, 56, 2227], [19, 27, 3382]]) {
            await click(...cell(a)); await click(...cell(b));
            await waitState(s => s.match.score === score, 'L2 ' + score);
        }
        await waitState(s => s.modal === '目标达成', 'L2 目标达成');
        await click(130, -91);
        await waitState(s => s.match.phase === 'chasing', 'L2 继续冲星');
        await click(...cell(16)); await click(...cell(17));
        await waitState(s => s.match.score === 3669, 'L2 第五步');
        await click(-163, -428);
        await click(...cell(17));
        const second = await waitState(s => s.screen === 'result' && s.match.score === 4605, '炸弹完成三星');
        assert.equal(second.match.steps, 15);
        assert.equal(second.profile.gold, 178);

        if (campaign) {
            for (let index = 2; index < campaign.length; index++) {
                await click(0, -347);
                const initial = await waitState(s => s.screen === 'play' && s.index === index, `第 ${index + 1} 关`);
                const { trace, profile, star, delivered } = campaign[index];
                const hasIce = index >= 2 && index <= 5;
                const initialIce = [6, 8, 14, 30][index - 2];
                if (hasIce) {
                    assert.equal(initial.match.ice.reduce((sum, layers) => sum + layers, 0), initialIce);
                    assert.equal(initial.match.goals.some(item => item.name === '清冰'), index >= 4);
                    await checkIceDisplay(initial.match);
                }
                if (index === 4 || index === 5 || index === 6) await screenshot(`smoke-level-${index + 1}.png`);
                let previousIce = initial.match.ice;
                let cracked = false;
                for (const { action, score, steps, phase } of trace) {
                    const current = await state();
                    if (current.modal === '目标达成') {
                        await click(130, -91);
                        await waitState(s => s.match.phase === 'chasing', '继续冲星');
                    }
                    if (current.modal === '剩余步数用完') {
                        await click(130, -91);
                        await waitState(s => !s.modal && s.match.steps === 3, '续步');
                    }
                    if (action.kind === 'swap') {
                        await click(...cell(action.a));
                        await click(...cell(action.b));
                    } else {
                        await click(-163, -428);
                        await click(...cell(action.center));
                    }
                    const updated = await waitState(s => s.match.score === score && s.match.steps === steps && s.match.phase === phase,
                        `第 ${index + 1} 关动作 ${score} 分、剩 ${steps} 步`);
                    if (hasIce) {
                        const ice = updated.match.ice;
                        assert.ok(ice.every((layers, i) => layers <= previousIce[i]), '冰层不能随重力或洗牌移到其他格子');
                        await checkIceDisplay(updated.match);
                        if (index === 5 && !cracked && ice.some((layers, i) => previousIce[i] === 2 && layers === 1)) {
                            cracked = true;
                            await screenshot('smoke-ice-cracked.png');
                        }
                        previousIce = ice;
                    }
                }
                const complete = await waitState(s => s.screen === 'result', `第 ${index + 1} 关结算`);
                assert.equal(complete.lastResult.star, star);
                if (index === 4 || index === 5) {
                    assert.ok(complete.match.ice.every(layers => layers === 0));
                    assert.deepEqual(complete.lastResult.goals.find(item => item.name === '清冰'),
                        { name: '清冰', value: initialIce, need: initialIce });
                }
                if (index === 5) assert.ok(cracked, '浏览器回放应观察到双层冰减为一层');
                const escort = complete.match.goals.find(goal => goal.name === '送达');
                if (escort) assert.equal(escort.value, delivered);
                for (const [key, value] of Object.entries(profile)) assert.equal(complete.profile[key], value, key);
                console.log(`Cocos Web 第 ${index + 1} 关实走通过`);
            }
        }

        await go(8101);
        await waitState(s => s.screen === 'menu' && s.profile.progress[2]?.best === 3, '浏览器重载后读档');
        if (campaign) {
            const persisted = await state();
            assert.equal(Object.keys(persisted.profile.progress).length, 8);
            assert.equal(persisted.profile.progress[20].best, 3);
            await click(0, -198);
            await waitState(s => s.screen === 'role', '角色界面');
            await click(207, 130);
            await waitState(s => s.profile.skills.bomb === 2, '技能升级');
            await click(207, -127);
            await waitState(s => s.profile.owned.charge, '购买充能星轨');
            await click(207, -127);
            await waitState(s => s.profile.rail === 'charge', '装备充能星轨');
            await click(207, -229);
            await waitState(s => s.profile.owned.steps, '购买步数星轨');
            await click(207, -229);
            await waitState(s => s.profile.rail === 'steps', '装备步数星轨并替换充能星轨');
            await screenshot('smoke-role.png');
            await click(-282, 477);
            await waitState(s => s.screen === 'menu', '返回主菜单');
        }
        await click(0, -280);
        await waitState(s => s.modal === '设置', '设置');
        await click(130, -91);
        await waitState(s => s.modal === '重置进度？', '重置确认');
        await click(130, -91);
        await waitState(s => s.screen === 'menu' && s.profile.experience === 0 && !s.modal, '重置档案');
        await call('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
        await go(8101);
        await waitState(s => s.screen === 'menu' && s.profile.experience === 0, '触控页面读空档');
        await touch([0, -104]);
        await waitState(s => s.screen === 'levels', '重置后选关');
        await touch([0, -435]);
        await waitState(s => s.screen === 'play', '种子 8101 的第 1 关');
        await touch(cell(52), cell(60));
        const swipe = await waitState(s => s.screen === 'result' && s.match.score === 5600, '触控滑动与直接三星');
        assert.equal(swipe.match.steps, 19);
        await touch([0, -347]);
        await waitState(s => s.screen === 'play' && s.index === 1, '触屏进入第 2 关');
        for (const [a, b, score] of [[53, 61, 287], [20, 21, 574], [27, 35, 4780]]) {
            await touch(cell(a));
            await touch(cell(b));
            await waitState(s => s.match.score === score, '触屏点选 L2 ' + score);
        }
        assert.deepEqual(errors, []);
        console.log('Cocos Web 实测通过：选关锁定、鼠标交换、暂停与锁定、冲星、炸弹、存档重载与重置、触屏滑动。');
    } finally {
        cdp?.close();
        const stopped = new Promise(resolve => browser.once('exit', resolve));
        if (browser.exitCode === null) browser.kill();
        await Promise.race([stopped, delay(1800)]);
        server.close();
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
