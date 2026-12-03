import {
    _decorator, BlockInputEvents, Component, Graphics, Label, Node, ResolutionPolicy,
    UIOpacity, profiler, sys, tween, view,
} from 'cc';
import { adjacent } from './Board';
import { BoardView, drawPiece } from './BoardView';
import { COLORS, LEVELS, Piece, piece, validateLevels, type Level } from './Levels';
import { Match, type Action, type Snapshot } from './Match';
import {
    ProfileStore, RAIL_PRICE, RAILS, SKILLS, UNLOCK, attributes, cooldown, levelInfo, loadout, openLevel,
    upgradeCost, type Rail, type Receipt, type Skill,
} from './Profile';
import { C, H, W, box, button, color, label, node, panel, popChildren, star, stars } from './Ui';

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
    private root!: Node;
    private page!: Node;
    private overlay!: Node;
    private store!: ProfileStore;
    private screen: Screen = 'menu';
    private roleBack: 'menu' | 'levels' = 'menu';
    private index = 0;
    private game: Match | null = null;
    private board!: BoardView;
    private hud!: Node;
    private skills!: Node;
    private footer!: Node;
    private notice!: Label;
    private modalName = '';
    private selected = -1;
    private aiming = false;
    private busy = false;
    private pauseQueued = false;
    private forcedSeed: number | null = null;
    private debugApi: object | null = null;
    private attempt = 0;

    start(): void {
        validateLevels();
        profiler?.hideStats();
        view.setDesignResolutionSize(W, H, ResolutionPolicy.SHOW_ALL);
        this.root = node(this.node, '星轨旅人', 0, 0, W, H);
        const background = node(this.root, '底色', 0, 0, W, H);
        box(background.addComponent(Graphics), 0, 0, W, H, 0, C.background);
        background.on(Node.EventType.TOUCH_END, () => {
            if (this.screen === 'play' && !this.busy && !this.modalName) this.cancelAiming();
        });
        this.page = node(this.root, '页面');
        this.overlay = node(this.root, '弹窗');
        this.store = new ProfileStore(sys.localStorage);
        this.configureDebug();
        this.menu();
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

    private change(screen: Screen): void {
        this.closeModal();
        this.screen = screen;
        popChildren(this.page);
    }

    private header(title: string, sub: string, back: () => void): void {
        button(this.page, '返回', -282, 477, 98, 48, back);
        label(this.page, title, 26, 475, 438, { size: 43, bold: true });
        label(this.page, sub, 0, 411, 648, { size: 22, tone: C.dim, height: 53, wrap: true });
    }

    private menu(): void {
        this.change('menu');
        this.game = null;
        const sky = node(this.page, '星轨插画', 0, 149);
        const g = sky.addComponent(Graphics);
        for (const radius of [124, 178, 237]) {
            g.ellipse(0, 0, radius, radius * 0.62);
            g.strokeColor = color('#233E64');
            g.lineWidth = 2;
            g.stroke();
        }
        for (const [x, y, size] of [[-277, 71, 9], [222, 110, 13], [-201, -96, 11], [283, -75, 8], [-24, 154, 8], [164, -131, 7]]) {
            star(g, x, y, size, size > 10 ? C.gold : C.teal);
        }
        panel(sky, 0, 0, 314, 214, '#13243D', '#345372', 26);
        const pieces = [0, 1, 0, 2, 4, 3, 1, 4];
        pieces.forEach((value, i) => {
            const x = (i % 4 - 1.5) * 68;
            const y = i < 4 ? 34 : -34;
            panel(sky, x, y, 62, 62, '#1B304E', undefined, 12);
            drawPiece(sky, i === 2 ? piece(Piece.Horizontal) : value, x, y);
        });
        label(this.page, '星轨旅人', 0, 391, 630, { size: 78, bold: true });
        label(this.page, '三消冒险与角色成长', 0, 322, 630, { size: 27, tone: C.teal });
        const available = !this.store.needsReset;
        button(this.page, this.store.hasProgress ? '继续旅程' : '开始旅程', 0, -104, 450, 76, () => this.levels(), available ? 'primary' : 'muted');
        button(this.page, '角色与装备', 0, -198, 450, 62, () => this.role('menu'));
        button(this.page, '设置', 0, -280, 450, 62, () => this.settings());
        if (this.store.issue) label(this.page, this.store.issue, 0, -388, 626, { size: 22, tone: C.warning, wrap: true, height: 75 });
        if (this.forcedSeed) label(this.page, `演示种子 ${this.forcedSeed}`, 0, -492, 576, { size: 19, tone: C.muted });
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

    private levels(): void {
        this.change('levels');
        this.game = null;
        const p = this.store.current;
        const stats = attributes(p);
        const info = levelInfo(p.experience);
        const cleared = Object.values(p.progress).filter(record => record.best > 0).length;
        const total = Object.values(p.progress).reduce((sum, record) => sum + record.best, 0);
        this.header('星轨地图', `通关 ${cleared} / 8     ·     星级 ${total} / 24`, () => this.menu());
        const summary = panel(this.page, 0, 335, 652, 90, C.panelDeep, C.stroke, 17);
        label(summary, `Lv ${stats.level}   经验 ${info.next ? info.current + '/' + info.next : '满级'}   ·   金币 ${p.gold}   ·   书 ${p.books}`,
            -64, 17, 475, { align: 'left', size: 22, bold: true });
        label(summary, `HP ${stats.hp}    ATK ${stats.atk}    STEP +${stats.step}    CHG ${stats.chg}%`,
            -51, -18, 500, { align: 'left', size: 20, tone: C.dim });
        button(summary, '角色', 244, 0, 119, 49, () => this.role('levels'));
        for (const [i, level] of LEVELS.entries()) {
            const unlocked = openLevel(p, i);
            const chosen = i === this.index;
            const card = panel(this.page, i % 2 === 0 ? -166 : 166, 232 - Math.floor(i / 2) * 108,
                318, 96, chosen ? C.tealDark : unlocked ? C.panel : C.panelDeep, chosen ? C.teal : C.stroke, 15);
            card.name = `第 ${i + 1} 关`;
            card.on(Node.EventType.TOUCH_END, () => { this.index = i; this.levels(); });
            label(card, String(i + 1).padStart(2, '0'), -115, 8, 65, { size: 32, tone: chosen ? C.teal : C.muted, bold: true });
            label(card, level.title, 41, 17, 206, { size: 26, bold: true, align: 'left', tone: unlocked ? C.ink : C.dim });
            if (unlocked) {
                stars(card, p.progress[level.id]?.best ?? 0, -44, -21, 10, 25);
                label(card, level.group, 76, -21, 124, { size: 19, tone: C.dim, align: 'right' });
            } else label(card, `先通过第 ${i} 关`, 41, -21, 206, { size: 19, tone: C.muted, align: 'left' });
        }
        const level = LEVELS[this.index];
        const preview = panel(this.page, 0, -269, 652, 218, C.panel, C.stroke);
        label(preview, `第 ${this.index + 1} 关   ·   ${level.title}`, 0, 66, 599, { size: 28, bold: true, align: 'left' });
        label(preview, this.describe(level), 0, 17, 599, { size: 23, tone: C.ink, align: 'left', height: 55, wrap: true });
        label(preview, `二星 ${level.t2.toLocaleString()} 分   ·   三星 ${level.t3.toLocaleString()} 分`,
            0, -28, 599, { size: 20, tone: C.gold, align: 'left' });
        label(preview, p.rail ? `当前装备  ${RAIL_LABEL[p.rail]}` : '星轨槽为空', 0, -69, 599, { size: 20, tone: C.dim, align: 'left' });
        const unlocked = openLevel(p, this.index);
        button(this.page, unlocked ? (p.progress[level.id]?.best ? '重玩关卡' : '进入关卡') : `先通过第 ${this.index} 关`,
            0, -435, 652, 72, () => this.begin(this.index), unlocked ? 'primary' : 'muted');
    }

    private describe(level: Level): string {
        const goals: string[] = [];
        if (level.score) goals.push(`分数 ≥ ${level.score.toLocaleString()}`);
        if (level.collect) goals.push(`收集${COLORS[level.collect[0]]} ${level.collect[1]} 枚`);
        if (level.ice?.goal) goals.push(`清除全部 ${level.ice.cells.length * level.ice.layers} 层冰`);
        if (level.escort) goals.push(`护送 ${level.escort.length} 只星仔到底行`);
        return goals.join('  ·  ') + (level.ice && !level.ice.goal ? '\n冰层仅供练习' : '');
    }

    private role(back: 'menu' | 'levels'): void {
        this.change('role');
        this.roleBack = back;
        const p = this.store.current;
        const stats = attributes(p);
        const info = levelInfo(p.experience);
        this.header('星轨行装', `金币 ${p.gold}     ·     技能书 ${p.books}`, () => back === 'menu' ? this.menu() : this.levels());
        const infoPanel = panel(this.page, 0, 311, 652, 157, C.panel, C.stroke, 18);
        label(infoPanel, `Lv ${info.level}`, -241, 41, 126, { size: 33, bold: true, tone: C.teal });
        label(infoPanel, info.next ? `经验 ${info.current} / ${info.next}` : '已满级', 106, 42, 374, { size: 23, tone: C.dim, align: 'right' });
        const progress = info.next ? info.current / info.next : 1;
        const bar = node(infoPanel, '经验进度', 0, 11).addComponent(Graphics);
        box(bar, 0, 0, 595, 8, 4, '#293F5C');
        if (progress > 0) box(bar, -297.5 + 297.5 * progress, 0, 595 * progress, 8, 4, C.teal);
        const profileStats = [
            ['生命 HP', String(stats.hp), `${Math.min(3, Math.floor(stats.hp / 20))} 次续步`],
            ['攻击 ATK', String(stats.atk), `外扩 ${Math.min(4, Math.floor(stats.atk / 10))} 格`],
            ['步数 STEP', `+${stats.step}`, `等级 ${stats.step - stats.bonusStep} + 装备 ${stats.bonusStep}`],
            ['充能 CHG', `${stats.chg}%`, `等级 ${stats.chg - stats.bonusChg} + 装备 ${stats.bonusChg}`],
        ];
        profileStats.forEach(([name, value, detail], index) => {
            const x = (index - 1.5) * 152;
            label(infoPanel, name, x, -16, 146, { size: 17, tone: C.dim });
            label(infoPanel, value, x, -38, 146, { size: 23, bold: true });
            label(infoPanel, detail, x, -62, 146, { size: 15, tone: C.dim });
        });
        label(this.page, '主动技能', -164, 199, 315, { bold: true, size: 26, align: 'left' });
        SKILLS.forEach((skill, i) => {
            const rank = p.skills[skill];
            const unlocked = info.level >= UNLOCK[skill];
            const cost = upgradeCost(rank);
            const card = panel(this.page, 0, 130 - i * 102, 652, 88, C.panelDeep, C.stroke, 15);
            label(card, `${NAMES[skill]}    ${unlocked ? 'Lv ' + rank : 'Lv ' + UNLOCK[skill] + ' 解锁'}`,
                -98, 19, 400, { bold: true, size: 24, align: 'left' });
            const desc = unlocked ? `${EFFECTS[skill][rank - 1]} · CD ${cooldown(skill, rank, stats.chg)} 步` : EFFECTS[skill][0];
            label(card, desc, -98, -18, 400, { tone: C.dim, size: 19, align: 'left' });
            const available = unlocked && cost > 0 && p.books >= cost;
            const title = !unlocked ? '未解锁' : !cost ? '已满级' : available ? `升级 · ${cost} 本` : `缺 ${cost - p.books} 本`;
            button(card, title, 207, 0, 177, 51, () => this.persist(() => this.store.upgrade(skill), () => this.role(back)),
                available ? 'primary' : 'muted');
        });
        label(this.page, '星轨槽', -164, -52, 315, { bold: true, size: 26, align: 'left' });
        label(this.page, p.rail ? `已装备 ${RAIL_LABEL[p.rail]}` : '空槽', 153, -52, 341, { size: 21, tone: C.teal, align: 'right' });
        RAILS.forEach((rail, i) => {
            const owned = p.owned[rail];
            const equipped = p.rail === rail;
            const card = panel(this.page, 0, -127 - i * 102, 652, 88, equipped ? C.tealDark : C.panelDeep, C.stroke, 15);
            label(card, RAIL_LABEL[rail] + (owned ? '  ·  已购' : ''), -99, 18, 398, { size: 24, bold: true, align: 'left' });
            label(card, rail === 'charge' ? '充能 +12%，缩短技能冷却' : '每局初始步数 +1', -99, -19, 398,
                { size: 20, align: 'left', tone: C.dim });
            const enough = p.gold >= RAIL_PRICE;
            const title = equipped ? '卸下' : owned ? '装备' : enough ? '购买 · 200 金' : `缺 ${RAIL_PRICE - p.gold} 金`;
            const action = () => owned ? this.store.equip(equipped ? null : rail) : this.store.buy(rail);
            button(card, title, 207, 0, 177, 51, () => this.persist(action, () => this.role(this.roleBack)),
                owned ? 'secondary' : enough ? 'primary' : 'muted');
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
            `${Date.now().toString(36)}-${++this.attempt}-${suffix}`);
        label(this.page, `${index + 1}  ·  ${level.title}`, -113, 483, 420, { size: 35, bold: true, align: 'left' });
        button(this.page, '暂停', 264, 482, 124, 52, () => this.pause());
        this.hud = node(this.page, '对局 HUD');
        this.board = new BoardView(this.page, -15, () => this.screen === 'play' && !this.busy && !this.modalName,
            (from, to) => this.boardInput(from, to), () => this.aiming, () => this.game!.loadout.skills.bomb);
        this.skills = node(this.page, '技能栏');
        this.footer = node(this.page, '冲星操作');
        this.notice = label(this.page, this.game.aid ? `连败援助 +3 步 · ${level.tip}` : level.tip, 0, -363, 648,
            { tone: C.dim, size: 21, height: 63, wrap: true });
        this.board.paint(this.game.snapshot(), !!level.escort);
        this.renderHud(this.game.snapshot());
        this.renderControls();
    }

    private renderHud(state: Snapshot, depth = 0): void {
        popChildren(this.hud);
        const counters = panel(this.hud, 0, 410, 652, 78, C.panel, C.stroke, 15);
        label(counters, '剩余步数', -260, 17, 107, { size: 18, tone: C.dim });
        label(counters, String(state.steps), -260, -14, 107, { size: 30, bold: true, tone: C.teal });
        label(counters, '得分', -55, 17, 214, { size: 18, tone: C.dim });
        label(counters, state.score.toLocaleString(), -55, -14, 214, { size: 31, bold: true });
        label(counters, depth > 1 ? `连锁 ×${depth}` : `Lv ${this.game!.loadout.level}`, 205, 0, 210,
            { size: 23, bold: true, tone: depth > 1 ? C.gold : C.dim });
        const goalPanel = panel(this.hud, 0, 345, 652, 44, C.panelDeep, undefined, 12);
        const goals = state.goals.map(goal => `${goal.value >= goal.need ? '✓ ' : ''}${goal.name} ${Math.min(goal.value, goal.need)} / ${goal.need}`);
        label(goalPanel, goals.join('        ·        '), 0, 0, 634, { size: 23, tone: C.ink, bold: true });
    }

    private renderControls(): void {
        const game = this.game!;
        popChildren(this.skills);
        popChildren(this.footer);
        SKILLS.forEach((skill, i) => {
            const rank = game.loadout.skills[skill];
            const cd = game.cd[skill];
            const status = !rank ? `Lv ${UNLOCK[skill]} 解锁` : cd ? `还需 ${cd} 步`
                : this.aiming && skill === 'bomb' ? '取消选点' : '可用';
            const enabled = !this.busy && rank > 0 && cd === 0;
            button(this.skills, `${NAMES[skill]} · ${status}`, i === 0 ? -163 : 163, -428, 310, 56, () => this.selectSkill(skill),
                enabled ? (this.aiming && skill === 'bomb' ? 'primary' : 'secondary') : 'muted');
        });
        if (game.phase === 'chasing') {
            const best = game.best!;
            const need = best.star === 1 ? game.level.t2 : game.level.t3;
            const stepsNeeded = best.star === 1 ? 2 : 4;
            const short = Math.max(0, need - game.score);
            label(this.footer, `保留 ${best.star} 星 · ${best.score.toLocaleString()} 分\n下一星 ${short ? '差 ' + short + ' 分' : '分数已达标'} · 评星剩 ${game.remaining}/${stepsNeeded} 步`,
                -86, -496, 470, { size: 19, height: 58, wrap: true, tone: C.gold, align: 'left' });
            button(this.footer, '结算', 251, -492, 150, 54, () => { if (!this.busy) this.finish(); }, this.busy ? 'muted' : 'primary');
        }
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
        const title = result.star ? (this.index === LEVELS.length - 1 ? '星途完成' : '关卡通过') : '再试一次';
        this.header(title, `第 ${this.index + 1} 关   ·   ${game.level.title}`, () => this.levels());
        const trophy = stars(this.page, result.star, 0, 298, 53, 127);
        if (result.star) {
            const opacity = trophy.addComponent(UIOpacity);
            opacity.opacity = 40;
            tween(opacity).to(0.32, { opacity: 255 }).start();
        }
        label(this.page, `${result.score.toLocaleString()} 分`, 0, 192, 650, { size: 49, bold: true });
        label(this.page, `二星 ${game.level.t2.toLocaleString()}  /  三星 ${game.level.t3.toLocaleString()}    ·    历史 ${receipt.best} 星`,
            0, 139, 650, { size: 21, tone: C.gold });
        const detail = panel(this.page, 0, 32, 652, 130, C.panel, C.stroke);
        result.goals.forEach((goal, i) => label(detail, `${goal.value >= goal.need ? '✓' : '○'}   ${goal.name}   ${goal.value} / ${goal.need}`,
            0, result.goals.length === 1 ? 0 : 26 - i * 52, 580,
            { bold: true, size: 27, tone: goal.value >= goal.need ? C.teal : C.dim }));
        const reward = panel(this.page, 0, -155, 652, 184, C.panelDeep, C.stroke);
        label(reward, `经验 +${receipt.experience}     金币 +${receipt.gold}     技能书 +${receipt.books}`,
            0, 53, 610, { size: 24, bold: true });
        const level = levelInfo(this.store.current.experience);
        label(reward, receipt.level > receipt.previousLevel ? `升级  Lv ${receipt.previousLevel} → Lv ${receipt.level}`
            : `Lv ${level.level}  ·  ${level.next ? '经验 ' + level.current + ' / ' + level.next : '满级'}`,
            0, 9, 610, { size: 24, tone: C.teal, bold: true });
        const progress = level.next ? level.current / level.next : 1;
        const bar = node(reward, '结算经验条', 0, -20).addComponent(Graphics);
        box(bar, 0, 0, 490, 8, 4, '#293F5C');
        if (progress) box(bar, -245 + 245 * progress, 0, 490 * progress, 8, 4, C.teal);
        const unlocked = SKILLS.filter(skill => receipt.previousLevel < UNLOCK[skill] && receipt.level >= UNLOCK[skill]);
        const added = receipt.level - receipt.previousLevel;
        const growth = added ? `HP +${5 * added} · ATK +${2 * added} · STEP +${Math.floor(receipt.level / 5) - Math.floor(receipt.previousLevel / 5)} · CHG +${2 * added}%` : '';
        label(reward, [growth, unlocked.length ? `新技能  ${unlocked.map(skill => NAMES[skill]).join('、')}` : ''].filter(Boolean).join('\n'),
            0, -53, 610, { size: 19, tone: C.gold, height: 53, wrap: true });
        if (result.star && this.index < LEVELS.length - 1) {
            button(this.page, '下一关', 0, -347, 652, 66, () => this.begin(this.index + 1), 'primary');
        } else if (!result.star) {
            button(this.page, '重试', 0, -347, 652, 66, () => this.begin(this.index), 'primary');
        }
        button(this.page, '返回选关', 0, -432, 652, 62, () => this.levels());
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

    private closeModal(): void {
        this.modalName = '';
        popChildren(this.overlay);
    }

    private showModal(title: string, message: string, choices: Choice[]): void {
        this.closeModal();
        this.modalName = title;
        const shade = node(this.overlay, '遮罩', 0, 0, W, H);
        box(shade.addComponent(Graphics), 0, 0, W, H, 0, '#060C1DCB');
        shade.addComponent(BlockInputEvents);
        const sheet = panel(shade, 0, 0, 622, 329, '#192B48', '#567695', 25);
        label(sheet, title, 0, 100, 566, { size: 39, bold: true });
        label(sheet, message, 0, 13, 548, { tone: C.dim, size: 24, height: 115, wrap: true });
        const width = 520 / choices.length;
        choices.forEach((choice, i) => button(sheet, choice.title, (i - (choices.length - 1) / 2) * width, -91, width - 12, 56,
            choice.select, choice.primary ? 'primary' : 'secondary'));
    }
}
