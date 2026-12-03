import { EventTouch, Label, Node, Prefab, Sprite, SpriteFrame, UITransform, UIOpacity, Vec3, instantiate, tween } from 'cc';
import { area } from './Board';
import { CELLS, EMPTY, Piece, SIZE, col, idx, kind, row, colorOf } from './Levels';
import type { Action, Round, Snapshot } from './Match';
import { child } from './Ui';

type Point = readonly [number, number];

export class BoardView {
    private readonly field: Node;
    private readonly tiles: Node;
    private readonly cells: readonly Node[];
    private readonly effects: readonly Node[];
    private readonly pitch: number;
    private readonly fieldWidth: number;
    private selection = -1;
    private target = -1;
    private finger: { id: number; cell: number; start: Point } | null = null;
    private visibleTiles = new Map<number, Node>();

    constructor(root: Node, private readonly piecePrefab: Prefab, private readonly art: ReadonlyMap<string, SpriteFrame>,
        private readonly inputEnabled: () => boolean, private readonly handle: (from: number, to?: number) => void,
        private readonly aiming: () => boolean, private readonly bombRank: () => number) {
        this.tiles = child(root, 'PieceClip/Pieces');
        const cells = child(root, 'Cells');
        const effects = child(root, 'Effects');
        this.cells = Array.from({ length: CELLS }, (_, i) => child(cells, 'Cell' + i));
        this.effects = Array.from({ length: CELLS }, (_, i) => child(effects, 'Effect' + i));
        this.field = child(root, 'Input');
        this.fieldWidth = this.field.getComponent(UITransform)!.width;
        this.pitch = this.fieldWidth / SIZE;
        this.field.on(Node.EventType.TOUCH_START, this.touchStart, this);
        this.field.on(Node.EventType.TOUCH_MOVE, this.touchMove, this);
        this.field.on(Node.EventType.TOUCH_END, this.touchEnd, this);
        this.field.on(Node.EventType.TOUCH_CANCEL, this.touchCancel, this);
    }

    reset(): void {
        this.finger = null;
        this.selection = -1;
        this.target = -1;
    }
    setSelected(cell: number): void { this.selection = cell; this.highlight(); }
    clearAiming(): void { this.target = -1; this.highlight(); }

    private center(index: number): Point {
        const { x, y } = this.cells[index].position;
        return [x, y];
    }

    private drawPiece(value: number, x: number, y: number): Node {
        const tile = instantiate(this.piecePrefab);
        const type = kind(value);
        const name = type === Piece.Escort ? 'escort' : type === Piece.Rainbow ? 'rainbow' : 'gem-' + colorOf(value);
        tile.getComponent(Sprite)!.spriteFrame = this.art.get(name)!;
        const mark = child(tile, 'Mark');
        const icon = type === Piece.Horizontal ? 'horizontal' : type === Piece.Vertical ? 'vertical' : type === Piece.Bomb ? 'bomb' : null;
        mark.active = !!icon;
        if (icon) mark.getComponent(Sprite)!.spriteFrame = this.art.get(icon)!;
        this.tiles.addChild(tile);
        tile.setPosition(x, y);
        return tile;
    }

    private point(event: EventTouch): Point {
        const p = event.getUILocation();
        const local = this.field.getComponent(UITransform)!.convertToNodeSpaceAR(new Vec3(p.x, p.y));
        return [local.x, local.y];
    }
    private cell(point: Point): number {
        const c = Math.floor((point[0] + this.fieldWidth / 2) / this.pitch);
        const r = Math.floor((this.fieldWidth / 2 - point[1]) / this.pitch);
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

    private mark(i: number, frame: string): void {
        const node = this.effects[i];
        node.getComponent(Sprite)!.spriteFrame = this.art.get(frame)!;
        node.active = true;
    }

    private clearMarks(): void {
        for (const node of this.effects) node.active = false;
    }

    private highlight(): void {
        this.clearMarks();
        if (this.target >= 0) {
            const large = this.bombRank() === 3;
            for (const i of area(this.target, large ? 5 : 3, large ? 5 : 3, large)) {
                this.mark(i, i === this.target ? 'focus' : 'aim');
            }
        }
        if (this.selection >= 0) this.mark(this.selection, 'focus');
    }

    paint(state: Snapshot, escort: boolean): void {
        for (const [i, cell] of this.cells.entries()) {
            const exit = escort && row(i) === SIZE - 1;
            const ice = state.ice[i];
            const frame = ice === 2 ? 'ice-deep' : ice ? 'ice' : exit ? 'exit' : (row(i) + col(i)) % 2 ? 'slot-alt' : 'slot';
            cell.getComponent(Sprite)!.spriteFrame = this.art.get(frame)!;
            child(cell, 'IceCount').getComponent(Label)!.string = ice ? String(ice) : '';
            child(cell, 'Exit').active = exit;
        }
        for (const tile of this.tiles.children.slice()) {
            tile.removeFromParent();
            tile.destroy();
        }
        this.visibleTiles.clear();
        state.board.forEach((value, i) => {
            if (value !== EMPTY) this.visibleTiles.set(i, this.drawPiece(value, ...this.center(i)));
        });
        this.highlight();
    }

    async exchange(a: number, b: number, accepted: boolean): Promise<void> {
        const first = this.visibleTiles.get(a), second = this.visibleTiles.get(b);
        if (!first || !second) return;
        const moves = [[first, a, b], [second, b, a]] as const;
        await Promise.all(moves.map(([tile, from, to]) => new Promise<void>(resolve => {
            const [x, y] = this.center(to);
            const motion = tween(tile).to(0.12, { position: new Vec3(x, y) }, { easing: 'quadOut' });
            if (!accepted) {
                const [startX, startY] = this.center(from);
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
        this.clearMarks();
        for (const i of marked) this.mark(i, round.cracked.includes(i) ? 'crack' : round.spawned.includes(i) ? 'spawn' : 'hit');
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
            const [x, y] = this.center(move.to);
            const startY = move.from < 0 ? y + (row(move.to) - row(move.from)) * this.pitch : this.center(move.from)[1];
            const existing = this.visibleTiles.get(move.from);
            const falling = existing ?? this.drawPiece(move.value, x, startY);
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
