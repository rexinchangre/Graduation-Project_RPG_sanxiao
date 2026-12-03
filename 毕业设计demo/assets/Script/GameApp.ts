import {
    _decorator, Component, Label, Node, Prefab, Sprite, SpriteFrame, Tween, UIOpacity, resources, sys, tween,
} from 'cc';
import { adjacent } from './Board';
import { BoardView } from './BoardView';
import { COLORS, LEVELS, validateLevels, type Level } from './Levels';
import { Match, type Action, type Snapshot } from './Match';
import {
    ProfileStore, RAIL_PRICE, RAILS, SKILLS, UNLOCK, attributes, cooldown, levelInfo, loadout, openLevel,
    upgradeCost, type Rail, type Receipt, type Skill,
} from './Profile';
import { child, showStars, text, wire, setButton } from './Ui';

const { ccclass } = _decorator;
type Screen = 'menu' | 'levels' | 'role' | 'play' | 'result';
type Choice = { title: string; select: () => void; primary?: boolean };
const NAMES: Record<Skill, string> = { bomb: '炸弹', shuffle: '洗牌' };
const RAIL_LABEL: Record<Rail, string> = { charge: '充能星轨', steps: '步数星轨' };
const EFFECTS: Record<Skill, readonly string[]> = {
    bomb: ['清除 3×3', '清除 3×3 并按攻击外扩', '清除 5×5 去四角并外扩'],
    shuffle: ['重排非护送棋子', '重排非护送棋子，冷却缩短', '只重排普通块，保留特殊块位置'],
};

@ccclass('GameApp')
export class GameApp extends Component {
    private store!: ProfileStore;
    private screen: Screen = 'menu';
    private roleBack: 'menu' | 'levels' = 'menu';
    private index = 0;
    private game: Match | null = null;
    private board!: BoardView;
    private notice!: Label;
    private modalName = '';
    private selected = -1;
    private aiming = false;
    private busy = false;
    private pauseQueued = false;
    private forcedSeed: number | null = null;
    private debugApi: object | null = null;
    private attempt = 0;

    private page!: Node;
    private pages!: Record<Screen, Node>;
    private overlay!: Node;
    private readonly frames = new Map<string, SpriteFrame>();

    start(): void {
        validateLevels();
        const root = child(this.node, 'Interface');
        const pages = child(root, 'Pages');
        this.pages = {
            menu: child(pages, 'Menu'), levels: child(pages, 'Levels'), role: child(pages, 'Role'),
            play: child(pages, 'Play'), result: child(pages, 'Result'),
        };
        this.overlay = child(root, 'Modal');
        const start = child(this.pages.menu, 'Start');
        setButton(start, '正在载入', false);
        resources.load('Piece', Prefab, (error, prefab) => {
            if (!this.isValid) return;
            if (error || !prefab) {
                setButton(start, '载入失败', false);
                text(this.pages.menu, 'Notice', '棋子资源载入失败，请重新预览。');
                console.error('[星轨旅人] 棋子 Prefab 加载失败', error);
                return;
            }
            this.mount(root, prefab);
        });
    }

    private mount(root: Node, piecePrefab: Prefab): void {
        for (const sample of child(root, 'SpriteLibrary').children) {
            this.frames.set(sample.name, sample.getComponent(Sprite)!.spriteFrame!);
        }
        child(root, 'Backdrop').on(Node.EventType.TOUCH_END, () => {
            if (this.screen === 'play' && !this.busy && !this.modalName) this.cancelAiming();
        });
        this.board = new BoardView(child(this.pages.play, 'Board'), piecePrefab, this.frames,
            () => this.screen === 'play' && !this.busy && !this.modalName,
            (from, to) => this.boardInput(from, to), () => this.aiming, () => this.game!.loadout.skills.bomb);
        this.notice = child(this.pages.play, 'Notice').getComponent(Label)!;
        this.wireActions();
        this.store = new ProfileStore(sys.localStorage);
        this.configureDebug();
        this.menu();
    }

    private wireActions(): void {
        const { menu, levels, role, play, result } = this.pages;
        wire(child(menu, 'Start'), () => this.levels());
        wire(child(menu, 'Role'), () => this.role('menu'));
        wire(child(menu, 'Settings'), () => this.settings());
        wire(child(levels, 'Back'), () => this.menu());
        wire(child(levels, 'Summary/Role'), () => this.role('levels'));
        wire(child(levels, 'Enter'), () => this.begin(this.index));
        LEVELS.forEach((_, index) => {
            wire(child(levels, 'Cards/Level' + (index + 1)), () => { this.index = index; this.levels(); });
        });
        wire(child(role, 'Back'), () => this.roleBack === 'menu' ? this.menu() : this.levels());
        SKILLS.forEach(skill => wire(child(role, skill + '/Action'), () =>
            this.persist(() => this.store.upgrade(skill), () => this.role(this.roleBack))));
        RAILS.forEach(rail => wire(child(role, rail + '/Action'), () => {
            const p = this.store.current;
            const apply = () => p.owned[rail] ? this.store.equip(p.rail === rail ? null : rail) : this.store.buy(rail);
            this.persist(apply, () => this.role(this.roleBack));
        }));
        wire(child(play, 'Pause'), () => this.pause());
        SKILLS.forEach(skill => wire(child(play, skill), () => this.selectSkill(skill)));
        wire(child(play, 'Chase/Finish'), () => { if (!this.busy) this.finish(); });
        wire(child(result, 'Back'), () => this.levels());
        wire(child(result, 'Levels'), () => this.levels());
        wire(child(result, 'Next'), () => this.begin(this.index + Number(!!this.game?.result?.star)));

        const sheet = child(this.overlay, 'Shade/Sheet');
        for (const count of [1, 2, 3]) {
            for (let index = 0; index < count; index++) {
                wire(child(sheet, 'Choices' + count + '/Choice' + index), () => this.choices[index]?.select());
            }
        }
    }

    private change(screen: Screen): void {
        this.closeModal();
        this.screen = screen;
        this.page = this.pages[screen];
        for (const page of Object.values(this.pages)) page.active = page === this.page;
    }

    private menu(): void {
        this.change('menu');
        this.game = null;
        setButton(child(this.page, 'Start'), this.store.hasProgress ? '继续旅程' : '开始旅程', !this.store.needsReset);
        text(this.page, 'Notice', this.store.issue);
        text(this.page, 'Seed', this.forcedSeed ? '演示种子 ' + this.forcedSeed : '');
    }

    private levels(): void {
        this.change('levels');
        this.game = null;
        const p = this.store.current;
        const stats = attributes(p);
        const info = levelInfo(p.experience);
        const records = Object.values(p.progress);
        const cleared = records.filter(record => record.best > 0).length;
        const total = records.reduce((sum, record) => sum + record.best, 0);
        text(this.page, 'Subtitle', '通关 ' + cleared + ' / 8　 ·　 星级 ' + total + ' / 24');
        const progress = info.next ? info.current + '/' + info.next : '满级';
        text(this.page, 'Summary/Economy', 'Lv ' + stats.level + '  ·  经验 ' + progress + '  ·  金币 ' + p.gold + '  ·  书 ' + p.books);
        text(this.page, 'Summary/Attributes', 'HP ' + stats.hp + '    ATK ' + stats.atk + '    STEP +' + stats.step + '    CHG ' + stats.chg + '%');
        LEVELS.forEach((level, i) => {
            const card = child(this.page, 'Cards/Level' + (i + 1));
            const unlocked = openLevel(p, i);
            child(card, 'Selected').active = this.index === i;
            child(card, 'Stars').active = unlocked;
            child(card, 'Group').active = unlocked;
            child(card, 'Locked').active = !unlocked;
            text(card, 'Title', level.title);
            text(card, 'Group', level.group);
            text(card, 'Locked', '先通过第 ' + i + ' 关');
            showStars(child(card, 'Stars'), p.progress[level.id]?.best ?? 0);
        });
        const level = LEVELS[this.index];
        text(this.page, 'Preview/Title', '第 ' + (this.index + 1) + ' 关　·　' + level.title);
        text(this.page, 'Preview/Goals', this.describe(level));
        text(this.page, 'Preview/Threshold', '二星 ' + level.t2.toLocaleString() + ' 分   ·   三星 ' + level.t3.toLocaleString() + ' 分');
        text(this.page, 'Preview/Gear', p.rail ? '当前装备  ' + RAIL_LABEL[p.rail] : '星轨槽为空');
        const open = openLevel(p, this.index);
        setButton(child(this.page, 'Enter'), open ? (p.progress[level.id]?.best ? '重玩关卡' : '进入关卡')
            : '先通过第 ' + this.index + ' 关', open);
    }

    private role(back: 'menu' | 'levels'): void {
        this.change('role');
        this.roleBack = back;
        const p = this.store.current;
        const stats = attributes(p);
        const info = levelInfo(p.experience);
        text(this.page, 'Subtitle', '金币 ' + p.gold + '　 ·　 技能书 ' + p.books);
        const profile = child(this.page, 'Profile');
        text(profile, 'Level', 'Lv ' + info.level);
        text(profile, 'Experience', info.next ? '经验 ' + info.current + ' / ' + info.next : '已满级');
        child(profile, 'Progress').getComponent(Sprite)!.fillRange = info.next ? info.current / info.next : 1;
        const details = [
            [String(stats.hp), Math.min(3, Math.floor(stats.hp / 20)) + ' 次续步'],
            [String(stats.atk), '外扩 ' + Math.min(4, Math.floor(stats.atk / 10)) + ' 格'],
            ['+' + stats.step, '等级 ' + (stats.step - stats.bonusStep) + ' + 装备 ' + stats.bonusStep],
            [stats.chg + '%', '等级 ' + (stats.chg - stats.bonusChg) + ' + 装备 ' + stats.bonusChg],
        ];
        details.forEach(([value, detail], index) => {
            const stat = child(profile, 'Stat' + index);
            text(stat, 'Value', value);
            text(stat, 'Detail', detail);
        });
        SKILLS.forEach(skill => {
            const card = child(this.page, skill);
            const rank = p.skills[skill];
            const unlocked = info.level >= UNLOCK[skill];
            const cost = upgradeCost(rank);
            text(card, 'Name', NAMES[skill] + '    ' + (unlocked ? 'Lv ' + rank : 'Lv ' + UNLOCK[skill] + ' 解锁'));
            text(card, 'Description', EFFECTS[skill][unlocked ? rank - 1 : 0]
                + (unlocked ? ' · CD ' + cooldown(skill, rank, stats.chg) + ' 步' : ''));
            const available = unlocked && cost > 0 && p.books >= cost;
            const title = !unlocked ? '未解锁' : !cost ? '已满级' : available ? '升级 · ' + cost + ' 本' : '缺 ' + (cost - p.books) + ' 本';
            setButton(child(card, 'Action'), title, available);
        });
        text(this.page, 'Equipped', p.rail ? '已装备 ' + RAIL_LABEL[p.rail] : '空槽');
        RAILS.forEach(rail => {
            const card = child(this.page, rail);
            const owned = p.owned[rail];
            const equipped = p.rail === rail;
            child(card, 'Selected').active = equipped;
            text(card, 'Name', RAIL_LABEL[rail] + (owned ? '  ·  已购' : ''));
            const enough = p.gold >= RAIL_PRICE;
            const title = equipped ? '卸下' : owned ? '装备' : enough ? '购买 · 200 金' : '缺 ' + (RAIL_PRICE - p.gold) + ' 金';
            setButton(child(card, 'Action'), title, owned || enough);
        });
    }

    private begin(index: number): void {
        if (!openLevel(this.store.current, index) || this.store.needsReset) return;
        this.change('play');
        this.index = index;
        this.selected = -1;
        this.aiming = false;
        this.busy = false;
        this.pauseQueued = false;
        const level = LEVELS[index];
        const seed = this.forcedSeed ?? Math.floor(Math.random() * 0xffffffff) + 1;
        const suffix = Math.floor(Math.random() * Number.MAX_SAFE_INTEGER).toString(36);
        this.game = new Match(level, loadout(this.store.current), seed, this.store.current.progress[level.id]?.failures ?? 0,
            Date.now().toString(36) + '-' + ++this.attempt + '-' + suffix);
        text(this.page, 'Title', (index + 1) + '  ·  ' + level.title);
        this.notice.string = this.game.aid ? '连败援助 +3 步 · ' + level.tip : level.tip;
        this.board.reset();
        this.board.paint(this.game.snapshot(), !!level.escort);
        this.renderHud(this.game.snapshot());
        this.renderControls();
    }

    private renderHud(state: Snapshot, depth = 0): void {
        text(this.page, 'Counters/Steps', String(state.steps));
        text(this.page, 'Counters/Score', state.score.toLocaleString());
        text(this.page, 'Counters/Combo', depth > 1 ? '连锁 ×' + depth : 'Lv ' + this.game!.loadout.level);
        const goals = state.goals.map(goal =>
            (goal.value >= goal.need ? '✓ ' : '') + goal.name + ' ' + Math.min(goal.value, goal.need) + ' / ' + goal.need);
        text(this.page, 'GoalStrip/Goals', goals.join('        ·        '));
    }

    private renderControls(): void {
        const game = this.game!;
        SKILLS.forEach(skill => {
            const rank = game.loadout.skills[skill];
            const cd = game.cd[skill];
            const status = !rank ? 'Lv ' + UNLOCK[skill] + ' 解锁' : cd ? '还需 ' + cd + ' 步'
                : this.aiming && skill === 'bomb' ? '取消选点' : '可用';
            const control = child(this.page, skill);
            control.getComponent(Sprite)!.spriteFrame = this.frames.get(this.aiming && skill === 'bomb' ? 'selected' : 'button-dark')!;
            setButton(control, NAMES[skill] + ' · ' + status, !this.busy && rank > 0 && cd === 0);
        });
        const chase = child(this.page, 'Chase');
        chase.active = game.phase === 'chasing';
        if (chase.active) {
            const best = game.best!;
            const need = best.star === 1 ? game.level.t2 : game.level.t3;
            const stepsNeeded = best.star === 1 ? 2 : 4;
            const short = Math.max(0, need - game.score);
            text(chase, 'Detail', '保留 ' + best.star + ' 星 · ' + best.score.toLocaleString() + ' 分\n下一星 '
                + (short ? '差 ' + short + ' 分' : '分数已达标') + ' · 评星剩 ' + game.remaining + '/' + stepsNeeded + ' 步');
            setButton(child(chase, 'Finish'), '结算', !this.busy);
        }
    }

    onDestroy(): void {
        if (typeof window === 'undefined') return;
        const target = window as typeof window & { __starTrail?: object };
        if (target.__starTrail === this.debugApi) delete target.__starTrail;
    }

    private configureDebug(): void {
        if (typeof window === 'undefined') return;
        const query = new URLSearchParams(window.location.search);
        const seed = Number(query.get('seed') ?? 0);
        if (Number.isSafeInteger(seed) && seed >= 1 && seed <= 0xffffffff) this.forcedSeed = seed;
        if (query.get('qa') !== '1') return;
        const target = window as typeof window & { __starTrail?: object };
        this.debugApi = {
            state: () => JSON.parse(JSON.stringify({
                screen: this.screen, modal: this.modalName, busy: this.busy, index: this.index,
                profile: this.store.current, lastResult: this.game?.result,
                match: this.game ? { seed: this.game.seed, phase: this.game.phase, ...this.game.snapshot() } : null,
            })),
        };
        target.__starTrail = this.debugApi;
    }

    private settings(): void {
        this.showModal('设置', '角色、装备和关卡记录保存在当前设备。', [
            { title: '关闭', select: () => this.closeModal() },
            { title: '重置进度', select: () => this.showModal('重置进度？', '将清空等级、资源、装备和关卡记录，并移除上一份档案。', [
                { title: '取消', select: () => this.settings() },
                { title: '确认重置', primary: true, select: () => this.persist(() => this.store.reset(), () => { this.index = 0; this.menu(); }) },
            ]) },
        ]);
    }

    private describe(level: Level): string {
        const goals: string[] = [];
        if (level.score) goals.push(`分数 ≥ ${level.score.toLocaleString()}`);
        if (level.collect) goals.push(`收集${COLORS[level.collect[0]]} ${level.collect[1]} 枚`);
        if (level.ice?.goal) goals.push(`清除全部 ${level.ice.cells.length * level.ice.layers} 层冰`);
        if (level.escort) goals.push(`护送 ${level.escort.length} 只星仔到底行`);
        return goals.join('  ·  ') + (level.ice && !level.ice.goal ? '\n冰层仅供练习' : '');
    }

    private selectSkill(skill: Skill): void {
        if (this.busy || this.modalName) return;
        if (skill === 'shuffle') {
            this.cancelAiming();
            void this.perform({ kind: 'shuffle' });
        } else {
            this.aiming = !this.aiming;
            this.selected = -1;
            this.board.setSelected(-1);
            this.board.clearAiming();
            this.notice.string = this.aiming ? '点选炸弹中心，也可点击棋盘外取消。' : this.game!.level.tip;
            this.renderControls();
        }
    }

    private cancelAiming(): void {
        if (!this.aiming) return;
        this.aiming = false;
        this.board.clearAiming();
        this.notice.string = this.game!.level.tip;
        this.renderControls();
    }

    private boardInput(from: number, to?: number): void {
        if (this.aiming) {
            this.cancelAiming();
            if (from >= 0) void this.perform({ kind: 'bomb', center: from });
            return;
        }
        if (to !== undefined && to >= 0) {
            void this.perform({ kind: 'swap', a: from, b: to });
            return;
        }
        if (to !== undefined) return;
        if (this.selected >= 0 && adjacent(this.selected, from)) {
            void this.perform({ kind: 'swap', a: this.selected, b: from });
            return;
        }
        this.selected = this.selected === from ? -1 : from;
        this.board.setSelected(this.selected);
    }

    private async perform(action: Action): Promise<void> {
        if (!this.game || this.busy || this.modalName) return;
        const game = this.game;
        this.busy = true;
        this.selected = -1;
        this.board.setSelected(-1);
        this.board.clearAiming();
        const turn = game.play(action);
        this.renderControls();
        try {
            if (!turn.accepted) {
                if (action.kind === 'swap') await this.board.exchange(action.a, action.b, false);
                if (turn.message) this.notice.string = turn.message;
            } else {
                const escort = !!game.level.escort;
                await this.board.animate(action, turn.rounds, (state, depth) => this.renderHud(state, depth), escort);
                if (turn.rearranged) await this.board.rearrange(game.snapshot(), escort);
                this.notice.string = turn.rearranged ? '棋盘已重排' : game.level.tip;
            }
        } finally {
            this.busy = false;
        }
        this.renderHud(game.snapshot());
        this.renderControls();
        this.routeMatch();
    }

    private routeMatch(): void {
        const game = this.game!;
        if (game.phase === 'finished') { this.finish(); return; }
        if (game.phase === 'victory-choice') {
            this.showModal('目标达成', `已保留 ${game.best!.star} 星与 ${game.best!.score.toLocaleString()} 分。\n可以结算，或用剩余步数继续冲星。`, [
                { title: '结算', select: () => this.finish() },
                { title: '继续冲星', select: () => {
                    this.pauseQueued = false; this.closeModal(); game.continueChasing(); this.renderControls();
                }, primary: true },
            ]);
            return;
        }
        if (game.phase === 'revive') {
            this.showModal('剩余步数用完', `还可续步 ${game.revives} 次，每次增加 3 步。\n续来的步数不计入评星剩余。`, [
                { title: '结束本局', select: () => { game.resolveRevive(false); this.finish(); } },
                { title: '+3 步', select: () => {
                    this.pauseQueued = false;
                    game.resolveRevive(true);
                    this.closeModal();
                    this.board.paint(game.snapshot(), !!game.level.escort);
                    this.renderHud(game.snapshot());
                    this.renderControls();
                    this.notice.string = `续步 +3 · 剩余 ${game.revives} 次机会`;
                }, primary: true },
            ]);
            return;
        }
        if (this.pauseQueued) { this.pauseQueued = false; this.pause(); }
    }

    private pause(): void {
        if (this.busy) { this.pauseQueued = true; return; }
        if (this.modalName || !this.game) return;
        this.cancelAiming();
        const chasing = !!this.game.best;
        const choices: Choice[] = [{ title: '继续', primary: true, select: () => this.closeModal() }];
        if (chasing) choices.push({ title: '结算', select: () => this.finish() });
        else {
            choices.push({ title: '重开', select: () => this.confirmLeave(true) });
            choices.push({ title: '退出', select: () => this.confirmLeave(false) });
        }
        this.showModal('暂停', chasing ? '可继续冲星，或结算已保留的成绩。' : '你可以继续当前对局。', choices);
    }

    private confirmLeave(restart: boolean): void {
        this.showModal(restart ? '重开本关？' : '退出对局？', '当前盘面将被放弃，已保存的进度会保留。', [
            { title: '取消', select: () => { this.closeModal(); this.pause(); } },
            { title: restart ? '重开' : '退出', select: () => restart ? this.begin(this.index) : this.levels(), primary: true },
        ]);
    }

    private finish(): void {
        const game = this.game!;
        game.finish();
        if (!game.result) return;
        const result = game.result;
        let receipt: Receipt;
        try { receipt = this.store.settle(result); }
        catch {
            this.showModal('保存失败', '当前结果仍保留。请重试保存，奖励只会发放一次。', [
                { title: '重试保存', select: () => this.finish(), primary: true },
            ]);
            return;
        }
        this.results(receipt);
    }

    private results(receipt: Receipt): void {
        const game = this.game!;
        const result = game.result!;
        this.change('result');
        text(this.page, 'Title', result.star ? (this.index === LEVELS.length - 1 ? '星途完成' : '关卡通过') : '再试一次');
        text(this.page, 'Subtitle', '第 ' + (this.index + 1) + ' 关　·　' + game.level.title);
        const trophy = child(this.page, 'Stars');
        showStars(trophy, result.star);
        const opacity = trophy.getComponent(UIOpacity)!;
        Tween.stopAllByTarget(opacity);
        opacity.opacity = result.star ? 45 : 255;
        if (result.star) tween(opacity).to(0.32, { opacity: 255 }).start();
        text(this.page, 'Score', result.score.toLocaleString() + ' 分');
        text(this.page, 'Threshold', '二星 ' + game.level.t2.toLocaleString() + '  /  三星 ' + game.level.t3.toLocaleString()
            + '    ·    历史 ' + receipt.best + ' 星');
        const detail = child(this.page, 'Detail');
        const goal = (i: number) => {
            const item = result.goals[i];
            return item ? (item.value >= item.need ? '✓' : '○') + '   ' + item.name + '   ' + item.value + ' / ' + item.need : '';
        };
        text(detail, 'Only', result.goals.length === 1 ? goal(0) : '');
        text(detail, 'First', result.goals.length > 1 ? goal(0) : '');
        text(detail, 'Second', goal(1));
        const reward = child(this.page, 'Reward');
        text(reward, 'Gain', '经验 +' + receipt.experience + '     金币 +' + receipt.gold + '     技能书 +' + receipt.books);
        const level = levelInfo(this.store.current.experience);
        text(reward, 'Level', receipt.level > receipt.previousLevel ? '升级  Lv ' + receipt.previousLevel + ' → Lv ' + receipt.level
            : 'Lv ' + level.level + '  ·  ' + (level.next ? '经验 ' + level.current + ' / ' + level.next : '满级'));
        child(reward, 'Progress').getComponent(Sprite)!.fillRange = level.next ? level.current / level.next : 1;
        const unlocked = SKILLS.filter(skill => receipt.previousLevel < UNLOCK[skill] && receipt.level >= UNLOCK[skill]);
        const plus = receipt.level - receipt.previousLevel;
        const growth = plus ? 'HP +' + 5 * plus + ' · ATK +' + 2 * plus + ' · STEP +'
            + (Math.floor(receipt.level / 5) - Math.floor(receipt.previousLevel / 5)) + ' · CHG +' + 2 * plus + '%' : '';
        text(reward, 'Unlock', [growth, unlocked.length ? '新技能  ' + unlocked.map(skill => NAMES[skill]).join('、') : '']
            .filter(Boolean).join('\n'));
        const next = child(this.page, 'Next');
        next.active = !result.star || this.index < LEVELS.length - 1;
        setButton(next, result.star ? '下一关' : '重试');
    }

    private persist(action: () => void, then: () => void): void {
        try { action(); }
        catch {
            this.showModal('保存失败', '上一次有效档案已保留。', [
                { title: '取消', select: () => this.closeModal() },
                { title: '重试保存', select: () => this.persist(action, then), primary: true },
            ]);
            return;
        }
        then();
    }

    private choices: Choice[] = [];

    private closeModal(): void {
        this.modalName = '';
        this.choices = [];
        this.overlay.active = false;
    }

    private showModal(title: string, message: string, choices: Choice[]): void {
        this.modalName = title;
        this.choices = choices;
        const sheet = child(this.overlay, 'Shade/Sheet');
        text(sheet, 'Title', title);
        text(sheet, 'Message', message);
        for (const count of [1, 2, 3]) child(sheet, 'Choices' + count).active = choices.length === count;
        const row = child(sheet, 'Choices' + choices.length);
        choices.forEach((choice, index) => {
            const control = child(row, 'Choice' + index);
            control.getComponent(Sprite)!.spriteFrame = this.frames.get(choice.primary ? 'selected' : 'button-dark')!;
            setButton(control, choice.title);
        });
        this.overlay.active = true;
    }
}
