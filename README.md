# 星轨旅人

使用 Cocos Creator 3.8.8 制作的三消 RPG 毕业设计 Demo。8 关依次教学分数、收集、清冰和护送。通关可升级角色、解锁炸弹与洗牌、购买并更换星轨。

## 在 Cocos 中打开

1. 在 GitHub Desktop 选择本地仓库 `Graduation-Project_RPG_sanxiao` 和 `LFB` 分支。
2. 用 Cocos Dashboard 导入仓库里的 [毕业设计demo](./毕业设计demo) 文件夹，选择 **3.8.8**。
3. 双击 [Main.scene](./毕业设计demo/assets/Scene/Main.scene)，点击顶部预览按钮，选择浏览器预览。

鼠标先后点两个相邻格即可交换，触屏也可从一个格子滑向相邻格。交换横线块或炸弹可以直接触发。达到 Lv2 后，点技能按钮，再点棋盘选择炸弹中心。

进度保存在当前浏览器地址对应的本地存储。开发固定种子时，在 Cocos 预览或 Web 构建页面的地址后加 `?seed=1001`。如果地址已经有参数，使用 `&seed=1001`。可在主菜单设置中重置进度。

## 开发与验证

- [在 Creator 编辑界面、代码结构与验收方法](./开发说明.md)
- [GitHub Desktop 保存与恢复](./开发说明.md#git-保存与恢复)

`assets` 下的 TypeScript、场景和配套 `.meta` 随 Git 一起保存。`library`、`temp`、`profiles`、`build` 由 Cocos 或测试生成。
