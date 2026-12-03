const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const project = path.resolve(__dirname, '..');
const defaultCompiler = 'E:/Creator/3.8.8/resources/app.asar.unpacked/node_modules/typescript/lib/tsc.js';
const compiler = process.env.COCOS_TSC || defaultCompiler;
const scratch = path.join(project, 'temp');
fs.mkdirSync(scratch, { recursive: true });
const out = fs.mkdtempSync(path.join(scratch, 'star-rail-core-'));
try {
    execFileSync(process.execPath, [compiler, '--target', 'ES2020', '--module', 'commonjs', '--strict',
        '--outDir', out, path.join(project, 'assets/Script/Match.ts')], { stdio: 'inherit' });
    run();
} finally {
    if (path.dirname(fs.realpathSync(out)) === fs.realpathSync(scratch)
        && path.basename(out).startsWith('star-rail-core-')) fs.rmSync(out, { recursive: true });
}

function run() {
    const { LEVELS, idx, col, row, colorOf, kind, piece, Piece, EMPTY, validateLevels } = require(path.join(out, 'Levels.js'));
    const { area, edges, canSwap, stable, combination, matchWave, swapWave, bombWave, gravity, seededRandom, shuffle } =
        require(path.join(out, 'Board.js'));
    const { Match, rating } = require(path.join(out, 'Match.js'));
    const { ProfileStore, SAVE_KEY, attributes, cooldown, emptyProfile, expNeeded, levelInfo, loadout, openLevel } =
        require(path.join(out, 'Profile.js'));

    function memory() {
        const values = new Map();
        return { fail: false, getItem: key => values.get(key) ?? null,
            setItem(key, value) { if (this.fail) throw new Error('磁盘写满'); values.set(key, value); } };
    }
    const swap = (a, b) => ({ kind: 'swap', a, b });
    const bomb = center => ({ kind: 'bomb', center });
    const make = (index, seed, profile = emptyProfile()) => new Match(LEVELS[index], loadout(profile), seed, 0, `test-${seed}-${index}`);
    validateLevels();
    for (let index = 0; index < LEVELS.length; index++) for (const seed of [1, 1001, 8101, 0xffffffff]) {
        assert.ok(stable(make(index, seed).board));
        assert.deepEqual(make(index, seed).board, make(index, seed).board);
    }

    const replays = [
        [1001, [
            [[38, 39, 910], [38, 46, 1450], [13, 21, 1910], [29, 37, 2190], [21, 29, 3420],
                [2, 3, 3600], [17, 18, 3880], [18, 26, 4420]],
            [[48, 49, 942], [40, 41, 1229], [48, 56, 2227], [19, 27, 3382], [16, 17, 3669], [17, null, 4605]],
        ], [12, 15]],
        [8101, [[[52, 60, 5600]], [[53, 61, 287], [20, 21, 574], [27, 35, 4780]]], [19, 17]],
    ];
    for (const [seed, stages, steps] of replays) {
        const store = new ProfileStore(memory());
        for (const [index, moves] of stages.entries()) {
            assert.ok(openLevel(store.current, index));
            const game = make(index, seed, store.current);
            for (const [a, b, score] of moves) {
                assert.ok(game.play(b === null ? bomb(a) : swap(a, b)).accepted);
                assert.equal(game.score, score, `seed=${seed} level=${game.level.id}`);
                if (game.phase === 'victory-choice') game.continueChasing();
            }
            assert.equal(game.result.star, 3);
            assert.equal(game.steps, steps[index]);
            const receipt = store.settle(game.result);
            assert.deepEqual(store.settle(game.result), receipt);
            if (seed === 1001 && index === 0) assert.deepEqual([receipt.experience, receipt.level], [193, 3]);
        }
        if (seed === 1001) assert.equal(store.current.gold, 178);
        console.log(`固定种子 ${seed} 的两关回放通过`);
    }

    const empty = () => Array(64).fill(EMPTY);
    for (const [cells, spawn] of [
        [[9, 10, 11, 12], Piece.Horizontal], [[9, 17, 25, 33], Piece.Vertical],
        [[9, 10, 11, 12, 13], Piece.Rainbow], [[17, 18, 19, 26, 34], Piece.Bomb],
        [[17, 18, 19, 25, 33], Piece.Bomb], [[17, 18, 19, 20, 21, 26, 34], Piece.Rainbow],
    ]) {
        const board = empty();
        cells.forEach(cell => { board[cell] = 2; });
        assert.deepEqual([...matchWave(board).spawn.values()].map(kind), [spawn]);
    }
    const cross = empty();
    cross[17] = piece(Piece.Horizontal, 2);
    cross[18] = piece(Piece.Vertical, 3);
    assert.equal(combination(cross, 17, 18).length, 15);
    assert.ok(combination(cross, 17, 18).includes(2));
    assert.ok(!combination(cross, 17, 18).includes(1));
    const ice = make(5, 1001);
    const [firstIce] = LEVELS[5].ice.cells;
    const right = firstIce + 1;
    ice.board[firstIce] = piece(Piece.Horizontal);
    ice.board[right] = piece(Piece.Vertical, 1);
    const combined = ice.play(swap(firstIce, right));
    assert.equal(combined.rounds[0].beforeFall.ice[firstIce], 1);
    assert.equal(combined.rounds[0].afterFall.ice[firstIce], 1);
    assert.equal(combined.rounds[0].cracked.filter(cell => cell === firstIce).length, 1);
    assert.equal(combined.rounds[0].beforeFall.ice[idx(5, 1)], 1);
    assert.equal(new Set(combined.rounds[0].removed).size, combined.rounds[0].removed.length);

    // 达标分已经满足，最后一处双层冰仍须清掉。两个受控首轮依次验证 2 → 1 → 0。
    const gate = make(5, 1001);
    gate.score = gate.level.score;
    gate.ice.fill(0);
    gate.ice[firstIce] = 2;
    for (const expected of [1, 0]) {
        gate.board = make(5, 1001).board;
        gate.board[firstIce] = piece(Piece.Horizontal);
        gate.board[right] = piece(Piece.Vertical, 1);
        const turn = gate.play(swap(firstIce, right));
        assert.equal(turn.rounds[0].beforeFall.ice[firstIce], expected);
        assert.equal(turn.rounds[0].afterFall.ice[firstIce], expected);
        assert.equal(gate.ice[firstIce], expected);
        assert.equal(Boolean(gate.best), expected === 0);
    }
    const fallBoard = empty();
    fallBoard[idx(4, 2)] = piece(Piece.Escort);
    fallBoard[idx(4, 1)] = 3;
    const fall = gravity(fallBoard, seededRandom(8));
    assert.equal(fall.delivered, 1);
    assert.equal(fallBoard[idx(4, 7)], 3);
    assert.equal(gravity(fallBoard, seededRandom(8)).delivered, 0);
    assert.equal(area(27, 5, 5, true).length, 21);

    const character = emptyProfile();
    character.experience = Array.from({ length: 6 }, (_, i) => expNeeded(i + 1)).reduce((a, b) => a + b, 0);
    assert.equal(attributes(character).level, 7);
    assert.equal(cooldown('bomb', 1, attributes(character).chg), 6);
    character.rail = 'charge';
    assert.equal(cooldown('bomb', 1, attributes(character).chg), 5);
    character.rail = 'steps';
    assert.equal(make(0, 1001, character).steps, 22);
    assert.equal(levelInfo(17749).level, 20);
    assert.deepEqual([1, 2, 3, 4].map(steps => rating(4200, steps, LEVELS[0])), [1, 2, 2, 3]);
    const aid = new Match(LEVELS[0], loadout(character), 1001, 2, 'aid');
    assert.equal(aid.steps - aid.remaining, 3);
    const invalid = edges.find(([a, b]) => !canSwap(aid.board, a, b));
    const before = aid.snapshot();
    assert.equal(aid.play(swap(...invalid)).accepted, false);
    assert.deepEqual(aid.snapshot(), before);
    assert.ok(aid.play(bomb(20)).accepted);
    assert.equal(aid.steps, before.steps);
    const storedCd = aid.cd.bomb;
    assert.equal(aid.play(bomb(20)).accepted, false);
    assert.equal(aid.cd.bomb, storedCd);
    const stalled = make(0, 1001, character);
    stalled.board.fill(0);
    const stalledBefore = stalled.snapshot();
    assert.equal(stalled.play({ kind: 'shuffle' }).accepted, false);
    assert.deepEqual(stalled.snapshot(), stalledBefore);
    stalled.recoverBoard();
    assert.ok(stable(stalled.board));
    const capped = make(0, 1001, character);
    // 连续补入同色，强制第 8 轮之后仍存在匹配。
    capped.random = () => 0;
    capped.board.fill(0);
    const bounded = capped.play(bomb(27));
    assert.equal(bounded.rounds.length, 8);
    assert.ok(bounded.rearranged && stable(capped.board));
    assert.equal(capped.score, bounded.rounds[7].afterFall.score);

    const last = make(2, 1001);
    last.steps = 1;
    last.score = 3999;
    last.colors[0] = 20;
    const matching = edges.find(([a, b]) => canSwap(last.board, a, b) && (() => {
        const board = last.board.slice();
        const wave = swapWave(board, a, b, last.loadout.extra);
        return [...wave.hits].some(i => !wave.spawn.has(i) && colorOf(board[i]) === 0);
    })());
    assert.ok(last.play(swap(...matching)).accepted);
    assert.equal(last.result.star, 1);
    assert.ok(last.ice.some(layers => layers > 0), '收集关的练习冰无需清完');
    const revival = make(0, 1001);
    revival.steps = 1;
    revival.play(swap(38, 39));
    assert.equal(revival.phase, 'revive');
    revival.resolveRevive(true);
    assert.deepEqual([revival.steps, revival.remaining, revival.revives], [3, 0, 0]);

    const storage = memory();
    const store = new ProfileStore(storage);
    const results = (runId, star, score = 3000) => ({ runId, star, score, levelId: 1, goals: [], remaining: 4 });
    store.settle(results('failed', 0));
    store.settle(results('failed', 0));
    assert.equal(store.current.progress[1].failures, 1);
    storage.fail = true;
    assert.throws(() => store.settle(results('a', 3, 4200)), /磁盘写满/);
    assert.equal(store.current.experience, 0);
    storage.fail = false;
    assert.deepEqual(store.settle(results('a', 3, 4200)), {
        runId: 'a', experience: 189, gold: 86, books: 2, previousLevel: 1, level: 3, best: 3,
    });
    store.settle(results('b', 1));
    assert.deepEqual([store.current.progress[1].best, store.current.books], [3, 2]);
    const previous = store.current.experience;
    store.settle(results('c', 3, 9800));
    assert.equal(store.current.books, 2);
    store.buy('charge');
    store.equip('charge');
    assert.equal(new ProfileStore(storage).current.rail, 'charge');
    const envelope = JSON.parse(storage.getItem(SAVE_KEY));
    storage.setItem(SAVE_KEY, JSON.stringify({ ...envelope, current: {} }));
    const restored = new ProfileStore(storage);
    assert.ok(restored.issue.includes('恢复'));
    assert.ok(restored.current.experience > previous);
    restored.reset();
    assert.deepEqual(new ProfileStore(storage).current, emptyProfile());
    storage.setItem(SAVE_KEY, '{');
    assert.ok(new ProfileStore(storage).needsReset);

    // 浏览器与测试都调用 Match；策略只读取首轮可见命中，用于走完整个新档。
    function choose(game) {
        let action;
        let best = -Infinity;
        const escortRows = Array(8).fill(-1);
        game.board.forEach((value, cell) => { if (kind(value) === Piece.Escort) escortRows[col(cell)] = row(cell); });
        function consider(candidate, wave, board) {
            let value = 0.08 * wave.bonus + 4.7 * wave.spawn.size;
            for (const cell of wave.hits) {
                if (wave.spawn.has(cell) || kind(board[cell]) === Piece.Escort) continue;
                value += game.score >= game.level.score && !game.best ? 0.4 : 1;
                if (game.level.collect && game.colors[game.level.collect[0]] < game.level.collect[1]
                    && colorOf(board[cell]) === game.level.collect[0]) value += 5;
                if (game.level.ice?.goal && game.ice[cell]) value += game.ice[cell] === 2 ? 8 : 12;
                if (escortRows[col(cell)] >= 0 && row(cell) > escortRows[col(cell)]) value += 6 + escortRows[col(cell)] * 0.35;
            }
            if (candidate.kind === 'bomb') value = value * 0.82 - 3;
            if (value > best) { best = value; action = candidate; }
        }
        for (const [a, b] of edges) {
            if (!canSwap(game.board, a, b)) continue;
            const board = game.board.slice();
            consider(swap(a, b), swapWave(board, a, b, game.loadout.extra), board);
        }
        if (game.loadout.skills.bomb && !game.cd.bomb) for (const center of game.board.keys()) {
            consider(bomb(center), bombWave(game.board, center, game.loadout.skills.bomb, game.loadout.extra), game.board);
        }
        return action;
    }

    for (const seed of [1001, 8101]) {
        const save = memory();
        let campaign = new ProfileStore(save);
        const stars = [];
        const replaysForBrowser = [];
        for (const index of LEVELS.keys()) {
            assert.ok(openLevel(campaign.current, index));
            const game = make(index, seed, campaign.current);
            let attempts = 0;
            const trace = [];
            while (!game.result) {
                assert.ok(attempts++ < 120);
                if (game.phase === 'revive') game.resolveRevive(true);
                if (game.phase === 'victory-choice') game.continueChasing();
                const fixed = replays.find(([value]) => value === seed)[1][index]?.[trace.length];
                const action = fixed ? (fixed[1] === null ? bomb(fixed[0]) : swap(fixed[0], fixed[1])) : choose(game);
                assert.ok(game.play(action).accepted);
                trace.push({ action, score: game.score, steps: game.steps, phase: game.phase });
            }
            assert.ok(game.result.star, `第 ${index + 1} 关没有走通`);
            stars.push(game.result.star);
            campaign.settle(game.result);
            campaign = new ProfileStore(save);
            replaysForBrowser.push({ trace, star: game.result.star, delivered: game.delivered,
                profile: { experience: campaign.current.experience, gold: campaign.current.gold, books: campaign.current.books } });
        }
        if (seed === 1001 && process.argv.includes('--record')) {
            fs.writeFileSync(path.join(scratch, 'browser-replay-1001.json'), JSON.stringify(replaysForBrowser));
        }
        assert.equal(Object.keys(campaign.current.progress).length, 8);
        console.log(`种子 ${seed} 空档连续通关并逐关重载存档，星数 ${stars.join('/')}`);
    }
    const locked = make(1, 1001).board;
    const rearranged = [400, 401, 402, 403, 404].map(seed => shuffle(locked, seededRandom(seed), true)).find(Boolean);
    assert.ok(rearranged && stable(rearranged));
    assert.equal(rearranged[27], locked[27]);
    console.log('匹配、特效、目标、技能、养成、存档边界通过');
}
