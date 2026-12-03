import { Color, EventTouch, Graphics, Label, Layers, Node, UITransform } from 'cc';

export const W = 720;
export const H = 1080;
export const C = {
    background: '#0B1225',
    panel: '#15233D',
    panelDeep: '#101C33',
    raised: '#1E3152',
    stroke: '#304769',
    ink: '#EDF5FF',
    dim: '#A3B7D4',
    muted: '#83A0BD',
    teal: '#79E9CF',
    tealDark: '#173C43',
    gold: '#FFE19B',
    warning: '#FFAE94',
};
export function color(value: string): Color { return new Color().fromHEX(value); }

export function node(parent: Node, name: string, x = 0, y = 0, width = 0, height = 0): Node {
    const child = new Node(name);
    child.layer = Layers.Enum.UI_2D;
    parent.addChild(child);
    child.setPosition(x, y);
    child.addComponent(UITransform).setContentSize(width, height);
    return child;
}

export function box(g: Graphics, x: number, y: number, w: number, h: number, radius: number,
    fill?: string, stroke?: string, line = 2): void {
    g.roundRect(x - w / 2, y - h / 2, w, h, radius);
    if (fill) { g.fillColor = color(fill); g.fill(); }
    if (stroke) { g.strokeColor = color(stroke); g.lineWidth = line; g.stroke(); }
}

export function panel(parent: Node, x: number, y: number, w: number, h: number,
    fill = C.panel, stroke?: string, radius = 22): Node {
    const child = node(parent, 'Panel', x, y, w, h);
    box(child.addComponent(Graphics), 0, 0, w, h, radius, fill, stroke);
    return child;
}

export interface TextOptions {
    tone?: string;
    size?: number;
    bold?: boolean;
    align?: 'left' | 'center' | 'right';
    height?: number;
    wrap?: boolean;
}
export function label(parent: Node, value: string, x: number, y: number, width: number, options: TextOptions = {}): Label {
    const { tone = C.ink, size = 24, bold = false, align = 'center', height = size * 1.42, wrap = false } = options;
    const child = node(parent, value || 'Label', x, y, width, height);
    const text = child.addComponent(Label);
    text.string = value;
    text.fontFamily = 'Microsoft YaHei, PingFang SC, sans-serif';
    text.fontSize = size;
    text.lineHeight = Math.round(size * 1.28);
    text.isBold = bold;
    text.color = color(tone);
    text.overflow = Label.Overflow.CLAMP;
    text.enableWrapText = wrap;
    text.horizontalAlign = align === 'left' ? Label.HorizontalAlign.LEFT : align === 'right'
        ? Label.HorizontalAlign.RIGHT : Label.HorizontalAlign.CENTER;
    text.verticalAlign = Label.VerticalAlign.CENTER;
    return text;
}

export function button(parent: Node, title: string, x: number, y: number, width: number, height: number,
    action: () => void, mode: 'primary' | 'secondary' | 'muted' = 'secondary'): Node {
    const child = node(parent, title, x, y, width, height);
    const g = child.addComponent(Graphics);
    const draw = (pressed: boolean): void => {
        g.clear();
        const fill = mode === 'primary' ? (pressed ? '#A0F6E4' : C.teal)
            : mode === 'muted' ? C.panelDeep : (pressed ? '#355279' : C.raised);
        box(g, 0, 0, width, height, 14, fill, mode === 'secondary' ? C.stroke : undefined);
    };
    draw(false);
    if (mode !== 'muted') {
        child.on(Node.EventType.TOUCH_START, (event: EventTouch) => { event.propagationStopped = true; draw(true); });
        child.on(Node.EventType.TOUCH_CANCEL, () => draw(false));
        child.on(Node.EventType.TOUCH_END, (event: EventTouch) => { event.propagationStopped = true; draw(false); action(); });
    }
    label(child, title, 0, 0, width - 12, { size: width < 126 ? 20 : 23, bold: true,
        tone: mode === 'primary' ? '#0A2632' : mode === 'muted' ? C.muted : C.ink });
    return child;
}

export function popChildren(parent: Node): void {
    for (const child of parent.children.slice()) {
        child.removeFromParent();
        child.destroy();
    }
}

export function path(g: Graphics, points: ReadonlyArray<readonly [number, number]>, fill: string): void {
    g.moveTo(points[0][0], points[0][1]);
    for (const [x, y] of points.slice(1)) g.lineTo(x, y);
    g.close();
    g.fillColor = color(fill);
    g.fill();
}

export function star(g: Graphics, x: number, y: number, radius: number, fill = C.gold): void {
    path(g, Array.from({ length: 10 }, (_, i) => {
        const angle = i * Math.PI / 5 + Math.PI / 2;
        const dist = radius * (i % 2 ? 0.46 : 1);
        return [x + Math.cos(angle) * dist, y + Math.sin(angle) * dist] as const;
    }), fill);
}

export function stars(parent: Node, count: number, x: number, y: number, radius: number, gap: number): Node {
    const holder = node(parent, '星级', x, y);
    const g = holder.addComponent(Graphics);
    for (let i = 0; i < 3; i++) star(g, (i - 1) * gap, 0, radius, i < count ? C.gold : '#3C516B');
    return holder;
}
