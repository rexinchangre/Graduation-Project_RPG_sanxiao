import { Button, Label, Node, Sprite } from 'cc';

export function child(parent: Node, path: string): Node {
    let node = parent;
    for (const name of path.split('/')) {
        const next = node.getChildByName(name);
        if (!next) throw new Error('缺少场景节点 ' + path + '，父节点 ' + parent.name);
        node = next;
    }
    return node;
}

export function text(parent: Node, path: string, value: string): void {
    const label = child(parent, path).getComponent(Label)!;
    if (label.string !== value) label.string = value;
}

export function wire(node: Node, onClick: () => void): void {
    node.on(Button.EventType.CLICK, onClick);
}

export function setButton(node: Node, title: string, enabled = true): void {
    node.getComponent(Button)!.interactable = enabled;
    node.getComponent(Sprite)!.grayscale = !enabled;
    text(node, 'Text', title);
}

export function showStars(node: Node, count: number): void {
    node.children.forEach((star, index) => { child(star, 'Lit').active = index < count; });
}
