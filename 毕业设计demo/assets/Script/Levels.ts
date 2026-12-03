export const SIZE = 8;
export const CELLS = SIZE * SIZE;
export const EMPTY = -1;
export enum Piece { Normal, Horizontal, Vertical, Bomb, Rainbow, Escort }
export const idx = (c: number, r: number) => r * SIZE + c;
export const col = (i: number) => i % SIZE;
export const row = (i: number) => Math.floor(i / SIZE);
export const piece = (kind: Piece, color = 0) => kind * 5 + color;
export const kind = (value: number): Piece => Math.floor(value / 5);
export const colorOf = (value: number) => value >= 0 && kind(value) < Piece.Rainbow ? value % 5 : -1;
export const COLORS = ['红色', '蓝色', '绿色', '黄色', '紫色'];
const cells = (encoded: string) => encoded.split(' ').map(([c, r]) => idx(Number(c), Number(r)));
export const FALLBACK: ReadonlyArray<readonly [number, number]> = [[58, 0], [59, 1], [60, 0], [51, 0]];

export interface Level {
    id: number;
    title: string;
    group: string;
    score: number;
    collect?: readonly [color: number, count: number];
    ice?: { cells: readonly number[]; layers: number; goal: boolean };
    escort?: readonly number[];
    preset?: readonly [cell: number, value: number];
    recommended: number;
    t2: number;
    t3: number;
    tip: string;
}

export const LEVELS: readonly Level[] = [
    { id: 1, title: '初见星轨', group: '分数', score: 2800, recommended: 1, t2: 3500, t3: 4200,
      tip: '交换相邻棋子，让三颗同色棋子连成直线。' },
    { id: 2, title: '流光轨迹', group: '分数', score: 3150, recommended: 3, t2: 3800, t3: 4500,
      preset: [idx(3, 3), piece(Piece.Horizontal, 0)], tip: '交换带横线的红棋子，可直接清除它换到的整行。' },
    { id: 7, title: '红晶拾遗', group: '收集', score: 4000, collect: [0, 21], recommended: 6, t2: 5200, t3: 6200,
      ice: { cells: cells('12 22 32 15 25 35'), layers: 1, goal: false },
      tip: '收集红色的同时累积分数。冰层是练习目标。' },
    { id: 8, title: '蓝晶潮汐', group: '收集', score: 4200, collect: [1, 22], recommended: 7, t2: 5400, t3: 6400,
      ice: { cells: cells('21 31 41 51 26 36 46 56'), layers: 1, goal: false },
      tip: '试着用同色特殊块、连锁和炸弹集中收集蓝色。' },
    { id: 13, title: '解冻时刻', group: '清冰', score: 4600, recommended: 8, t2: 5400, t3: 6400,
      preset: [idx(1, 1), piece(Piece.Bomb, 2)],
      ice: { cells: cells('11 21 12 22 51 61 52 62 25 35 26 55 65 66'), layers: 1, goal: true },
      tip: '交换左上的绿色炸弹，清除周围冰层。清完冰还需达到分数线。' },
    { id: 14, title: '双层霜冻', group: '清冰', score: 4900, recommended: 9, t2: 5500, t3: 6600,
      ice: { cells: cells('11 21 31 51 61 71 23 33 43 54 64 74 36 46 56'), layers: 2, goal: true },
      tip: '数字 2 表示双层冰，同一格需要在两轮中分别消除。' },
    { id: 19, title: '星仔归途', group: '护送', score: 0, recommended: 10, t2: 5300, t3: 6300,
      escort: cells('02 12 52 62'), tip: '优先消除星仔下方的棋子，把四只星仔送到绿色底行。' },
    { id: 20, title: '穿越星海', group: '护送', score: 0, recommended: 10, t2: 5500, t3: 6600,
      preset: [idx(3, 4), piece(Piece.Bomb, 1)], escort: cells('01 11 51 61'),
      tip: '用蓝色炸弹打开路径。绿色底行是出口，分数用于评星。' },
];

export function validateLevels(): void {
    if (LEVELS.map(level => level.id).join(',') !== '1,2,7,8,13,14,19,20') throw new Error('关卡发布顺序错误');
    for (const level of LEVELS) {
        const valid = (cell: number) => Number.isInteger(cell) && cell >= 0 && cell < CELLS;
        const fixed = [...(level.escort ?? []), ...(level.preset ? [level.preset[0]] : [])];
        const ice = level.ice?.cells ?? [];
        const escort = level.escort ?? [];
        if (level.score < 0 || level.t2 < level.score || level.t3 <= level.t2
            || (level.collect && (level.collect[0] < 0 || level.collect[0] >= COLORS.length || level.collect[1] <= 0))
            || (level.ice && ![1, 2].includes(level.ice.layers))
            || fixed.some(cell => !valid(cell) || FALLBACK.some(([fallback]) => fallback === cell))
            || new Set(fixed).size !== fixed.length
            || ice.some(cell => !valid(cell)) || new Set(ice).size !== ice.length
            || escort.some(cell => row(cell) >= 7 || FALLBACK.some(([required]) => row(required) < 7
                && col(cell) === col(required) && row(cell) <= row(required)))
            || new Set(escort.map(col)).size !== escort.length) {
            throw new Error(`L${level.id} 配置无效`);
        }
    }
}
