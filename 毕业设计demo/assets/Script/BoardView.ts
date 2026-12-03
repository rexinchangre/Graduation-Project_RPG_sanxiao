import { EventTouch, Graphics, Mask, Node, UITransform, UIOpacity, Vec3, tween } from 'cc';
import { area } from './Board';
import { CELLS, EMPTY, Piece, SIZE, col, idx, kind, row, colorOf } from './Levels';
import type { Action, Round, Snapshot } from './Match';
import { C, box, color, node, path, popChildren, star } from './Ui';

const PITCH = 76;
const GRID = SIZE * PITCH;
const TOP = (SIZE - 1) * PITCH / 2;
const TILE_COLORS = [
    ['#FF7A92', '#BB486E', '#FFD3D9'],
    ['#6CB2FB', '#366ED0', '#BDE7FF'],
    ['#76E6BA', '#2EAE8D', '#C2FFE4'],
    ['#F8CD7C', '#DB9153', '#FFF3B9'],
    ['#BC9FFB', '#7856BD', '#EDE0FF'],
];
export const boardCenter = (i: number): readonly [number, number] => [col(i) * PITCH - TOP, TOP - row(i) * PITCH];

function gemstone(g: Graphics, shape: number, tone: readonly string[]): void {
    const [fill, shadow, light] = tone;
    switch (shape) {
        case 0:
            g.circle(0, 0, 24);
            g.fillColor = color(fill);
            g.fill();
            path(g, [[-21, -8], [0, -23], [21, -8], [1, -16]], shadow);
            break;
        case 1:
            path(g, [[0, 28], [25, 0], [0, -27], [-25, 0]], fill);
            path(g, [[0, 28], [25, 0], [0, -27], [10, 0]], shadow);
            break;
        case 2:
            box(g, 0, 0, 47, 47, 12, fill);
            path(g, [[-22, -12], [22, -12], [15, -22], [-15, -22]], shadow);
            break;
        case 3:
            path(g, [[0, 27], [28, -20], [-28, -20]], fill);
            path(g, [[0, 27], [28, -20], [7, -20], [11, -9]], shadow);
            break;
        default:
            path(g, [[-13, 24], [13, 24], [27, 0], [13, -24], [-13, -24], [-27, 0]], fill);
            path(g, [[13, 24], [27, 0], [13, -24], [16, 0]], shadow);
    }
    box(g, -8, 10, 14, 4, 2, light);
}

export function drawPiece(parent: Node, value: number, x: number, y: number): Node {
    const tile = node(parent, '棋子', x, y, 60, 60);
    const g = tile.addComponent(Graphics);
    const type = kind(value);
    if (type === Piece.Escort) {
        g.circle(0, 0, 28);
        g.fillColor = color('#375D54');
        g.fill();
        star(g, 0, 1, 25, '#FFF2B4');
        g.circle(-5, -1, 2);
        g.circle(5, -1, 2);
        g.fillColor = color('#43394C');
        g.fill();
    } else if (type === Piece.Rainbow) {
        g.circle(0, 0, 24);
        g.fillColor = color('#F0F8FF');
        g.fill();
        TILE_COLORS.forEach(([fill], index) => {
            const angle = index * Math.PI * 2 / 5;
            g.circle(Math.cos(angle) * 14, Math.sin(angle) * 14, 5);
            g.fillColor = color(fill);
            g.fill();
        });
        star(g, 0, 0, 11, '#576689');
    } else {
        const hue = colorOf(value);
        gemstone(g, hue, TILE_COLORS[hue]);
        if (type === Piece.Horizontal || type === Piece.Vertical) {
            const horizontal = type === Piece.Horizontal;
            box(g, 0, 0, horizontal ? 34 : 12, horizontal ? 12 : 34, 5, '#243456');
            box(g, 0, 0, horizontal ? 26 : 5, horizontal ? 5 : 26, 2, '#F4FBFF');
        }
        if (type === Piece.Bomb) {
            g.circle(1, -2, 13);
            g.fillColor = color('#263550');
            g.fill();
            star(g, 11, 12, 9, '#FFF3AE');
        }
    }
    return tile;
}

type Point = readonly [number, number];

export class BoardView {
    readonly root: Node;
    private readonly field: Node;
    private readonly tiles: Node;
    private readonly fx: Graphics;
    private readonly frame: Graphics;
    private selection = -1;
    private target = -1;
    private finger: { id: number; cell: number; start: Point } | null = null;
    private visibleTiles = new Map<number, Node>();

    constructor(parent: Node, y: number, private readonly inputEnabled: () => boolean,
        private readonly handle: (from: number, to?: number) => void,
        private readonly aiming: () => boolean, private readonly bombRank: () => number) {
        this.root = node(parent, '棋盘容器', 0, y);
        this.frame = node(this.root, '冰层和棋槽').addComponent(Graphics);
        const clipped = node(this.root, '棋盘裁剪', 0, 0, GRID, GRID);
        clipped.addComponent(Mask);
        this.tiles = node(clipped, '棋子层');
        this.fx = node(this.root, '命中特效').addComponent(Graphics);
        this.field = node(this.root, '棋盘输入', 0, 0, GRID, GRID);
        this.field.on(Node.EventType.TOUCH_START, this.touchStart, this);
        this.field.on(Node.EventType.TOUCH_MOVE, this.touchMove, this);
        this.field.on(Node.EventType.TOUCH_END, this.touchEnd, this);
        this.field.on(Node.EventType.TOUCH_CANCEL, this.touchCancel, this);
    }

    setSelected(cell: number): void { this.selection = cell; this.highlight(); }
    clearAiming(): void { this.target = -1; this.highlight(); }

    private point(event: EventTouch): Point {
        const p = event.getUILocation();
        const local = this.field.getComponent(UITransform)!.convertToNodeSpaceAR(new Vec3(p.x, p.y));
        return [local.x, local.y];
    }
    private cell(point: Point): number {
        const c = Math.floor((point[0] + GRID / 2) / PITCH);
        const r = Math.floor((GRID / 2 - point[1]) / PITCH);
        return c < 0 || c >= SIZE || r < 0 || r >= SIZE ? -1 : idx(c, r);
    }
    private touchStart(event: EventTouch): void {
        event.propagationStopped = true;
        if (!this.inputEnabled() || this.finger) return;
        const start = this.point(event);
        const cell = this.cell(start);
        if (cell < 0) return;
        this.finger = { id: event.getID() ?? -1, cell, start };
        if (this.aiming()) { this.target = cell; this.highlight(); }
    }
    private touchMove(event: EventTouch): void {
        event.propagationStopped = true;
        if (!this.inputEnabled() || !this.aiming() || this.finger?.id !== (event.getID() ?? -1)) return;
        this.target = this.cell(this.point(event));
        this.highlight();
    }
    private touchEnd(event: EventTouch): void {
        event.propagationStopped = true;
        const finger = this.finger;
        if (!finger || finger.id !== (event.getID() ?? -1)) return;
        this.finger = null;
        if (!this.inputEnabled()) return;
        const point = this.point(event);
        if (this.aiming()) {
            this.handle(this.cell(point));
            return;
        }
        const dx = point[0] - finger.start[0], dy = point[1] - finger.start[1];
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) {
            this.handle(finger.cell);
            return;
        }
        const c = col(finger.cell) + (Math.abs(dx) >= Math.abs(dy) ? Math.sign(dx) : 0);
        const r = row(finger.cell) - (Math.abs(dx) < Math.abs(dy) ? Math.sign(dy) : 0);
        this.handle(finger.cell, c < 0 || c >= SIZE || r < 0 || r >= SIZE ? -1 : idx(c, r));
    }
    private touchCancel(event: EventTouch): void {
        if (this.finger?.id === (event.getID() ?? -1)) {
            // Cocos 对离开棋盘边缘的滑动派发 TOUCH_CANCEL，仍按方向输入。
            if (this.aiming()) {
                this.finger = null;
                this.handle(-1);
            } else {
                const p = this.point(event);
                const start = this.finger.start;
                if (Math.max(Math.abs(p[0] - start[0]), Math.abs(p[1] - start[1])) >= 24) this.touchEnd(event);
                else this.finger = null;
            }
        }
    }

    private highlight(): void {
        this.fx.clear();
        if (this.target >= 0) {
            const large = this.bombRank() === 3;
            for (const i of area(this.target, large ? 5 : 3, large ? 5 : 3, large)) {
                const [x, y] = boardCenter(i);
                box(this.fx, x, y, 67, 67, 11, undefined, i === this.target ? C.gold : '#BAA770', 3);
            }
        }
        if (this.selection >= 0) {
            const [x, y] = boardCenter(this.selection);
            box(this.fx, x, y, 71, 71, 12, undefined, C.teal, 4);
        }
    }

    private backdrop(state: Snapshot, escort: boolean): void {
        this.frame.clear();
        box(this.frame, 0, 0, GRID + 16, GRID + 16, 23, '#0C172C', '#304769');
        for (const i of state.board.keys()) {
            const [x, y] = boardCenter(i);
            const exit = escort && row(i) === SIZE - 1;
            const ice = state.ice[i];
            const fill = ice ? (ice === 2 ? '#234B72' : '#1B3859') : exit ? '#1E4545' : '#172640';
            box(this.frame, x, y, 70, 70, 11, fill, ice ? '#70BFE9' : exit ? '#4D8A73' : undefined);
            if (ice) {
                box(this.frame, x + 24, y + 24, 8, 3, 1, '#BCEBFF');
                if (ice === 2) box(this.frame, x + 24, y + 17, 8, 3, 1, '#BCEBFF');
            }
            if (exit) box(this.frame, x, y - 27, 23, 3, 1, '#7BE7B1');
        }
    }

    paint(state: Snapshot, escort: boolean): void {
        this.backdrop(state, escort);
        popChildren(this.tiles);
        this.visibleTiles.clear();
        state.board.forEach((value, i) => {
            if (value !== EMPTY) this.visibleTiles.set(i, drawPiece(this.tiles, value, ...boardCenter(i)));
        });
        this.highlight();
    }

    async exchange(a: number, b: number, accepted: boolean): Promise<void> {
        const first = this.visibleTiles.get(a), second = this.visibleTiles.get(b);
        if (!first || !second) return;
        const moves = [[first, a, b], [second, b, a]] as const;
        await Promise.all(moves.map(([tile, from, to]) => new Promise<void>(resolve => {
            const [x, y] = boardCenter(to);
            const motion = tween(tile).to(0.12, { position: new Vec3(x, y) }, { easing: 'quadOut' });
            if (!accepted) {
                const [startX, startY] = boardCenter(from);
                motion.delay(0.035).to(0.14, { position: new Vec3(startX, startY) }, { easing: 'quadOut' });
            }
            motion.call(() => resolve()).start();
        })));
        if (accepted) {
            this.visibleTiles.set(a, second);
            this.visibleTiles.set(b, first);
        }
    }

    async clear(round: Round): Promise<void> {
        const marked = new Set([...round.removed, ...round.spawned]);
        this.fx.clear();
        for (const i of marked) {
            const [x, y] = boardCenter(i);
            const tint = round.cracked.includes(i) ? '#C3F3FD' : round.spawned.includes(i) ? C.gold
                : marked.size >= 6 ? '#B9E9FF' : '#5C7399';
            box(this.fx, x, y, 66, 66, 12, undefined, tint, 3);
        }
        await Promise.all(Array.from(marked, i => {
            const tile = this.visibleTiles.get(i);
            if (!tile) return Promise.resolve();
            return new Promise<void>(resolve => tween(tile).to(0.13, { scale: new Vec3(0.2, 0.2, 1) },
                { easing: 'quadIn' }).call(() => resolve()).start());
        }));
    }

    async fall(round: Round, escort: boolean): Promise<void> {
        this.paint(round.beforeFall, escort);
        await Promise.all(round.falls.map(move => {
            const [x, y] = boardCenter(move.to);
            const startY = TOP - row(move.from) * PITCH;
            const existing = this.visibleTiles.get(move.from);
            const falling = existing ?? drawPiece(this.tiles, move.value, x, startY);
            if (!existing) falling.addComponent(UIOpacity).opacity = 25;
            if (move.delivered) {
                tween(falling.addComponent(UIOpacity)).to(0.21, { opacity: 0 }).start();
            } else if (!existing) {
                tween(falling.getComponent(UIOpacity)!).to(0.15, { opacity: 255 }).start();
            }
            return new Promise<void>(resolve => tween(falling).to(0.22, { position: new Vec3(x, y) }, { easing: 'quadInOut' })
                .call(() => resolve()).start());
        }));
        this.paint(round.afterFall, escort);
    }

    async rearrange(state: Snapshot, escort: boolean): Promise<void> {
        const root = this.tiles.getComponent(UIOpacity) ?? this.tiles.addComponent(UIOpacity);
        await new Promise<void>(resolve => tween(root).to(0.1, { opacity: 40 }).call(() => resolve()).start());
        this.paint(state, escort);
        await new Promise<void>(resolve => tween(root).to(0.18, { opacity: 255 }).call(() => resolve()).start());
    }

    async animate(action: Action, rounds: Round[], render: (state: Snapshot, depth: number) => void, escort: boolean): Promise<void> {
        if (action.kind === 'swap') await this.exchange(action.a, action.b, true);
        for (const round of rounds) {
            await this.clear(round);
            render(round.beforeFall, round.depth);
            await this.fall(round, escort);
            render(round.afterFall, round.depth);
        }
    }
}
